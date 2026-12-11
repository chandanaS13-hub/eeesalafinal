// ---- storage for music and video (survives leaving the page and restarting the app)
const dbReady = new Promise((ok, bad) => {
  const r = indexedDB.open("aura", 1);
  r.onupgradeneeded = () => ["music", "video"].forEach((n) => r.result.createObjectStore(n, { keyPath: "id" }));
  r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
});
async function db(store, op, arg) {
  const d = await dbReady;
  return new Promise((ok, bad) => {
    const t = d.transaction(store, op === "getAll" ? "readonly" : "readwrite");
    const r = t.objectStore(store)[op](arg);
    t.oncomplete = () => ok(r.result); t.onerror = () => bad(t.error);
  });
}
function el(tag, text, parent) {
  const e = document.createElement(tag); e.textContent = text; if (parent) parent.appendChild(e); return e;
}
function button(text, fn, parent) {
  const b = el("button", text, parent); b.type = "button"; b.className = "text-button"; b.onclick = fn; return b;
}

// ---- music playlist
let tracks = [], current = 0;
audioFile.multiple = true;
const playlist = el("div", "", audioFile.closest(".page-section"));
function playTrack(i) {
  if (!tracks.length) return false;
  current = (i + tracks.length) % tracks.length;
  audioPlayer.src = URL.createObjectURL(tracks[current].blob);
  document.querySelector("#track-name").textContent = tracks[current].name;
  audioPlayer.play().catch(() => {});
  return true;
}
async function loadTracks() {
  tracks = await db("music", "getAll");
  playlist.innerHTML = "";
  tracks.forEach((t, i) => {
    const row = el("div", "", playlist); row.className = "mini-item";
    button(t.name, () => playTrack(i), row);
    button("×", async () => { await db("music", "delete", t.id); loadTracks(); }, row);
  });
}
audioFile.addEventListener("change", async () => {
  for (const f of Array.from(audioFile.files)) await db("music", "put", { id: uid(), name: f.name, blob: f });
  audioFile.value = ""; loadTracks();
});
audioPlayer.addEventListener("ended", () => playTrack(current + 1));
loadTracks();

// ---- camera switch and video recording
const camBar = document.querySelector("#start-camera").parentElement;
button("Switch front/back", () => {
  window.auraFacing = window.auraFacing === "user" ? "environment" : "user";
  stopCamera(); startCamera();
}, camBar);
let recorder = null;
const recordButton = button("Record video", () => {
  if (recorder) { recorder.stop(); return; }
  if (!cameraStream) { cameraStatus.textContent = "Start the camera first"; return; }
  const chunks = [];
  recorder = new MediaRecorder(cameraStream);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = async () => {
    await db("video", "put", { id: uid(), blob: new Blob(chunks, { type: recorder.mimeType }) });
    recorder = null; recordButton.textContent = "Record video"; cameraStatus.textContent = "Video saved in Gallery";
  };
  recorder.start(); recordButton.textContent = "Stop recording";
}, camBar);
async function renderVideos() {
  if (galleryFilter !== "videos") return;
  const videos = await db("video", "getAll");
  galleryGrid.textContent = videos.length ? "" : "No videos yet.";
  videos.forEach((v) => {
    const box = el("figure", "", galleryGrid);
    const player = el("video", "", box); player.controls = true; player.style.width = "100%";
    player.src = URL.createObjectURL(v.blob);
    button("Delete", async () => { await db("video", "delete", v.id); renderVideos(); }, box);
  });
}
document.querySelectorAll("[data-gallery-filter]").forEach((b) => b.addEventListener("click", renderVideos));

// ---- spoken reminders
const baseNotify = addNotification;
addNotification = (text, category) => { baseNotify(text, category); if (category === "Reminders") speak(text); };

// ---- voice / chat commands
function localDate(d) { return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
const baseCommand = handleLocalCommand;
handleLocalCommand = (command) => {
  const c = command.toLowerCase().replace(/[.!?]+$/, "").trim();
  let m;
  if (/\b(stop|pause)\b.*\b(music|song)\b/.test(c)) { audioPlayer.pause(); return "Music paused."; }
  if (/\bnext (song|track)\b/.test(c)) return playTrack(current + 1) ? "Playing the next song." : "Add songs on the Music page first.";
  if (/\bplay\b.*\b(music|songs?)\b/.test(c)) return playTrack(current) ? "Playing music." : "Add songs on the Music page first.";
  if (/\btake\b.*\b(photo|picture|selfie)\b/.test(c)) {
    window.auraFacing = c.includes("selfie") ? "user" : window.auraFacing;
    openSection("camera");
    startCamera().then(() => setTimeout(() => document.querySelector("#take-photo").click(), 1500));
    return "Taking a photo.";
  }
  if ((m = c.match(/remind me to (.+?) (?:in (\d+) minutes?|at (\d{1,2})(?::(\d\d))? ?(a\.?m\.?|p\.?m\.?)?)$/))) {
    const d = new Date();
    if (m[2]) d.setMinutes(d.getMinutes() + Number(m[2]));
    else {
      let h = Number(m[3]);
      if (m[5]) h = (h % 12) + (m[5][0] === "p" ? 12 : 0);
      d.setHours(h, Number(m[4] || 0), 0, 0);
      if (d < new Date()) d.setDate(d.getDate() + 1);
    }
    state.reminders.push({ id: uid(), title: m[1], date: localDate(d), time: d.toTimeString().slice(0, 5) });
    reminderAlarmEnabled = state.settings.reminderAlarmEnabled = true;
    saveData(); renderReminders();
    return `Reminder set: ${m[1]} at ${d.toTimeString().slice(0, 5)}.`;
  }
  if ((m = c.match(/^(?:add|create)(?: a| new)? task (?:to |called )?(.+)$/) || c.match(/^add (.+) to (?:my )?tasks?$/))) {
    state.tasks.push({ id: uid(), title: m[1], date: localDate(new Date()), priority: taskPriority.value, complete: false });
    saveData(); renderTasks();
    return `Task added: ${m[1]}.`;
  }
  if ((m = c.match(/^(?:move |go |turn )(forward|back|backward|reverse|left|right)$/))) {
    setPreviewCommand(m[1].startsWith("back") ? "reverse" : m[1]);
    return `Sending ${m[1]} command.`;
  }
  if (/\b(auto|autonomous|avoid)\b.*\b(mode|obstacles?)\b/.test(c)) {
    robotHttp("GET", "/A").catch(() => speak("Robot is offline."));
    return "Requesting obstacle avoidance mode.";
  }
  if ((m = c.match(/^(?:servo|look) (left|right|cent(?:er|re))$/))) {
    robotHttp("GET", m[1] === "left" ? "/SL" : m[1] === "right" ? "/SR" : "/SC").catch(() => speak("Robot is offline."));
    return `Looking ${m[1]}.`;
  }
  return baseCommand(command);
};

// ---- live robot monitor (reads the ESP8266 /status and announces changes)
const statusPage = document.querySelector("#status");
button("Start obstacle avoidance", () => processCommand("autonomous mode"), statusPage);
button("Stop robot", () => processCommand("stop robot"), statusPage);
["left", "centre", "right"].forEach((d) => button(`Servo ${d}`, () => processCommand(`servo ${d}`), statusPage));
el("h3", "Robot monitor", statusPage);
const monitor = el("pre", "Waiting for robot…\n", statusPage);
monitor.style.cssText = "height:220px;overflow:auto;white-space:pre-wrap";
function card(name, value) {
  statusPage.querySelectorAll(".metric-card").forEach((m) => {
    if (m.querySelector("p").textContent === name) m.querySelector("strong").textContent = value;
  });
}
let lastEvent = "", polling = false;
setInterval(async () => {
  if (polling || document.hidden) return;
  polling = true;
  try {
    const s = JSON.parse((await robotHttp("GET", "/status", null, 1000)).text);
    card("Motor status", s.motor);
    card("Obstacle sensor", s.distance === 999 ? "No reading" : `${s.obstacle ? "Object detected" : "Clear"} · ${s.distance} cm`);
    const event = s.obstacle ? `Object detected. ${s.motor}` : s.motor;
    if (event !== lastEvent) {
      lastEvent = event;
      monitor.textContent += `${new Date().toLocaleTimeString()}  ${event}\n`;
      monitor.scrollTop = monitor.scrollHeight;
      speak(event);
    }
  } catch (error) { card("Motor status", "Unknown"); }
  finally { polling = false; }
}, 1000);

// ---- setup help in Settings
const help = el("article", "", document.querySelector(".settings-grid"));
help.className = "card settings-card";
el("h3", "Setup guide", help);
[
  "Gemini key: open aistudio.google.com, choose Get API key, paste it above and tap Save settings.",
  "Model: gemini-3.5-flash-lite (leave blank to use it).",
  "Robot: join Wi-Fi AURA_ROBOT (password 12345678), keep mobile data on, robot address 192.168.4.1.",
  "Backend URL: leave blank.",
  "Voice commands: play music, next song, take a photo, add task buy milk, remind me to study in 5 minutes, move forward, stop robot, autonomous mode.",
].forEach((line) => el("p", line, help));

// ---- wiring fixes from the app: no code change needed
const controlPage = document.querySelector("#control");
el("h3", "Motor wiring fix", controlPage);
[["flipL", "Reverse left motor (IN1/IN2)"], ["flipR", "Reverse right motor (IN3/IN4)"]].forEach(([key, text]) => {
  const label = el("label", "", controlPage); label.style.display = "block";
  const box = el("input", "", label); box.type = "checkbox"; box.checked = !!state.settings[key];
  box.onchange = () => { state.settings[key] = box.checked; saveData(); };
  label.append(" " + text);
});
el("p", "Upload new robot code over Wi-Fi: open http://192.168.4.1/update in Chrome (user admin, password aura12345).", controlPage);
const baseHttp = robotHttp;
robotHttp = (method, path, body, timeout) =>
  baseHttp(method, path, path === "/move" ? { ...body, flipL: !!state.settings.flipL, flipR: !!state.settings.flipR } : body, timeout);
