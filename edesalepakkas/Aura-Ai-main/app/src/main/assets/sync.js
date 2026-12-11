// Two-phone sync through Supabase: tasks, reminders, photos, music and videos.
let sync = {};
try { sync = JSON.parse(localStorage.getItem("aura_sync")) || {}; } catch (e) {}
// To pre-connect every phone, paste your Supabase values between the quotes.
const DEFAULT_URL = "", DEFAULT_KEY = "";
if (!sync.url && DEFAULT_URL) sync = { url: DEFAULT_URL, key: DEFAULT_KEY, seen: {}, cursor: "1970-01-01T00:00:00Z" };
const keep = () => localStorage.setItem("aura_sync", JSON.stringify(sync));

const syncCard = el("article", "", document.querySelector(".settings-grid"));
syncCard.className = "card settings-card";
el("h3", "Two-phone sync", syncCard);
function field(placeholder, value) {
  const i = el("input", "", syncCard); i.placeholder = placeholder; i.value = value || ""; return i;
}
const urlInput = field("Supabase Project URL", sync.url);
const keyInput = field("Supabase publishable (anon) key", sync.key);
let syncStatus;
button("Save and sync", () => {
  sync = { url: urlInput.value.trim().replace(/\/+$/, ""), key: keyInput.value.trim(), seen: {}, cursor: "1970-01-01T00:00:00Z" };
  keep(); runSync();
}, syncCard);
syncStatus = el("p", "Enter the same URL and key on both phones.", syncCard);

async function api(path, options = {}) {
  const headers = { apikey: sync.key, ...options.headers };
  if (sync.key.startsWith("eyJ")) headers.Authorization = `Bearer ${sync.key}`;
  const r = await fetch(sync.url + path, { ...options, headers });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
  return r;
}
const upsert = (row) => api("/rest/v1/items?on_conflict=id", {
  method: "POST", body: JSON.stringify(row),
  headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" }
});
function hash(o) {
  const s = JSON.stringify(o, Object.keys(o).sort());
  let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}
const LISTS = ["tasks", "reminders", "gallery"], FILES = ["music", "video"];

async function push() {
  for (const kind of [...LISTS, ...FILES]) {
    const isFile = FILES.includes(kind);
    const local = isFile ? await db(kind, "getAll") : state[kind];
    for (const item of [...local]) {
      const data = isFile ? { id: item.id, name: item.name || "", type: item.blob.type } : item;
      const h = hash(data);
      if (sync.seen[item.id]?.h === h) continue;
      if (isFile) await api(`/storage/v1/object/aura/${item.id}`, {
        method: "POST", body: item.blob, headers: { "Content-Type": item.blob.type || "application/octet-stream" }
      }).catch((e) => { if (!/Duplicate|exists|409/.test(e.message)) throw e; });
      await upsert({ id: item.id, kind, data, deleted: false });
      sync.seen[item.id] = { k: kind, h }; keep();
    }
    const ids = new Set(local.map((i) => i.id));
    for (const [id, s] of Object.entries(sync.seen)) {
      if (s.k !== kind || ids.has(id)) continue;
      await upsert({ id, kind, data: {}, deleted: true });
      delete sync.seen[id]; keep();
    }
  }
}

async function pull() {
  const rows = await (await api(`/rest/v1/items?select=*&updated_at=gt.${encodeURIComponent(sync.cursor)}&order=updated_at.asc&limit=100`)).json();
  const changed = new Set();
  for (const row of rows) {
    const { id, kind, data, deleted } = row;
    const h = deleted ? null : hash(data);
    if (deleted || sync.seen[id]?.h !== h) {
      if (FILES.includes(kind)) {
        if (deleted) await db(kind, "delete", id);
        else {
          const file = await fetch(`${sync.url}/storage/v1/object/public/aura/${id}`);
          if (!file.ok) throw new Error("File download failed");
          await db(kind, "put", { id, name: data.name, blob: await file.blob() });
        }
        changed.add(kind);
      } else if (LISTS.includes(kind)) {
        const i = state[kind].findIndex((x) => x.id === id);
        if (deleted) { if (i >= 0) state[kind].splice(i, 1); }
        else if (i >= 0) state[kind][i] = data;
        else state[kind].unshift(data);
        changed.add(kind);
      }
    }
    if (deleted) delete sync.seen[id]; else sync.seen[id] = { k: kind, h };
    if (changed.has(kind) && LISTS.includes(kind) && !saveData()) throw new Error("Phone storage is full");
    sync.cursor = row.updated_at; keep();
  }
  if (changed.has("tasks")) renderTasks();
  if (changed.has("reminders")) renderReminders();
  if (changed.has("gallery")) renderGallery();
  if (changed.has("music")) loadTracks();
  if (changed.has("video")) renderVideos();
}

let syncing = false;
async function runSync() {
  if (!sync.url || !sync.key || syncing) return;
  syncing = true;
  try { await push(); await pull(); syncStatus.textContent = `Synced at ${new Date().toLocaleTimeString()}`; }
  catch (error) { syncStatus.textContent = `Sync problem: ${error.message}`; }
  finally { syncing = false; }
}
setInterval(runSync, 5000);
runSync();
