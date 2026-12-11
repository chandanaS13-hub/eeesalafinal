const AURA_PERSONA =
  "You are AURA, a friendly AI assistant inside a robotic-assistant app. " +
  "Answer clearly and briefly in plain text (no markdown tables). " +
  "You cannot move the robot yourself; the app handles robot commands.";
const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const IS_APP_ORIGIN = location.hostname === "appassets.androidplatform.net";
const nativeBridge = window.AuraNative || null;

function loadStored(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    if (value === null || value === undefined) return fallback;
    if (Array.isArray(fallback) !== Array.isArray(value)) return fallback;
    return value;
  } catch (error) {
    return fallback;
  }
}

const state = {
  tasks: loadStored("aura_tasks", []),
  reminders: loadStored("aura_reminders", []),
  messages: loadStored("aura_messages", []),
  settings: loadStored("aura_settings", {}),
  alarmedReminders: loadStored("aura_alarmed_reminders", []),
  notifications: loadStored("aura_notifications", []),
  gallery: loadStored("aura_gallery", []),
};

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const navLinks = document.querySelectorAll(".nav-link");
const sections = document.querySelectorAll(".page-section");
const sidebar = document.querySelector("#sidebar");
const sidebarBackdrop = document.querySelector("#sidebar-backdrop");
const menuButton = document.querySelector("#menu-button");

function setMenu(open) {
  sidebar.classList.toggle("open", open);
  sidebarBackdrop.classList.toggle("show", open);
  document.body.classList.toggle("menu-open", open);
  menuButton.setAttribute("aria-expanded", String(open));
}

function openSection(sectionId) {
  const safeSectionId = sectionId || "home";
  const target = document.querySelector(`#${CSS.escape(safeSectionId)}`);
  if (!target || !target.classList.contains("page-section")) return;
  sections.forEach((section) => section.classList.toggle("active", section.id === safeSectionId));
  navLinks.forEach((link) => link.classList.toggle("active", link.dataset.section === safeSectionId));
  setMenu(false);
  window.scrollTo({ top: 0, behavior: "auto" });
  history.replaceState(null, "", `#${safeSectionId}`);
}

navLinks.forEach((link) => link.addEventListener("click", () => openSection(link.dataset.section)));
document.querySelectorAll("[data-section]").forEach((element) => {
  if (element.classList.contains("nav-link")) return;
  element.addEventListener("click", () => openSection(element.dataset.section));
});

menuButton.addEventListener("click", () => setMenu(!sidebar.classList.contains("open")));
sidebarBackdrop.addEventListener("click", () => setMenu(false));
document.addEventListener("keydown", (event) => { if (event.key === "Escape") setMenu(false); });

window.addEventListener("hashchange", () => {
  const sectionId = location.hash.slice(1);
  if (sectionId) openSection(sectionId);
});

// Called by the Android shell when the back button is pressed. true = handled, false = let the app close.
window.auraHandleBack = () => {
  if (sidebar.classList.contains("open")) { setMenu(false); return true; }
  const active = document.querySelector(".page-section.active");
  if (active && active.id !== "home") { openSection("home"); return true; }
  return false;
};

const initialSection = location.hash.slice(1);
openSection(initialSection && document.querySelector(`#${CSS.escape(initialSection)}.page-section`) ? initialSection : "home");

// Returns false when the browser refuses to store (storage full / blocked) instead of throwing.
function saveData() {
  try {
    localStorage.setItem("aura_tasks", JSON.stringify(state.tasks));
    localStorage.setItem("aura_reminders", JSON.stringify(state.reminders));
    localStorage.setItem("aura_messages", JSON.stringify(state.messages));
    localStorage.setItem("aura_settings", JSON.stringify(state.settings));
    localStorage.setItem("aura_alarmed_reminders", JSON.stringify(state.alarmedReminders));
    localStorage.setItem("aura_notifications", JSON.stringify(state.notifications));
    localStorage.setItem("aura_gallery", JSON.stringify(state.gallery));
    return true;
  } catch (error) {
    console.warn("AURA: could not save data", error);
    return false;
  }
}

function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => window.clearTimeout(timer));
}

function escapeHtml(value) {
  const element = document.createElement("div");
  element.textContent = value;
  return element.innerHTML;
}

function formatDate(dateString) {
  if (!dateString) return "";
  const date = new Date(`${dateString}T00:00:00`);
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function todayLabel() {
  const now = new Date();
  document.querySelector("#today-label").textContent =
    new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now);
  const hour = now.getHours();
  document.querySelector("#greeting-label").textContent =
    hour < 12 ? "GOOD MORNING" : hour < 17 ? "GOOD AFTERNOON" : "GOOD EVENING";
}
todayLabel();
window.setInterval(() => todayLabel(), 60_000);

const taskForm = document.querySelector("#task-form");
const taskList = document.querySelector("#task-list");
const taskTitle = document.querySelector("#task-title");
const taskDate = document.querySelector("#task-date");
const taskPriority = document.querySelector("#task-priority");
let taskFilter = "today";

function setDefaultTaskDate() {
  const today = new Date();
  const offset = today.getTimezoneOffset();
  taskDate.value = new Date(today.getTime() - offset * 60_000).toISOString().slice(0, 10);
}
setDefaultTaskDate();

taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!taskTitle.value.trim()) return;
  state.tasks.push({
    id: uid(),
    title: taskTitle.value.trim(),
    date: taskDate.value,
    priority: taskPriority.value,
    complete: false,
  });
  taskTitle.value = "";
  saveData();
  renderTasks();
});

function toggleTask(id) {
  const task = state.tasks.find((item) => item.id === id);
  if (task) task.complete = !task.complete;
  saveData();
  renderTasks();
}

function deleteTask(id) {
  state.tasks = state.tasks.filter((item) => item.id !== id);
  saveData();
  renderTasks();
}

function renderTasks() {
  const sorted = [...state.tasks].sort((a, b) => `${a.date}`.localeCompare(`${b.date}`));
  const today = new Date();
  const todayString = new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  let filtered = sorted;
  if (taskFilter === "today") filtered = sorted.filter((task) => task.date === todayString);
  if (taskFilter === "upcoming") filtered = sorted.filter((task) => task.date > todayString && !task.complete);
  if (taskFilter === "completed") filtered = sorted.filter((task) => task.complete);
  if (taskFilter === "overdue") filtered = sorted.filter((task) => task.date < todayString && !task.complete);
  const html = filtered.map((task) => `
    <div class="data-item${task.complete ? " complete" : ""}">
      <button class="item-check" type="button" aria-label="${task.complete ? "Mark incomplete" : "Mark complete"}" data-task-toggle="${task.id}">${task.complete ? "✓" : ""}</button>
      <span class="item-title">${escapeHtml(task.title)}</span>
      <span class="item-meta">${formatDate(task.date)} · ${escapeHtml(task.priority)}</span>
      <button class="delete-button" type="button" aria-label="Delete task" data-task-delete="${task.id}">×</button>
    </div>`).join("");
  taskList.innerHTML = html || '<p class="empty-list">No tasks added yet.</p>';
  const todayTasks = sorted.filter((task) => task.date === todayString && !task.complete).slice(0, 4);
  document.querySelector("#home-tasks").innerHTML = todayTasks.length
    ? todayTasks.map((task) => `<div class="mini-item"><span>${escapeHtml(task.title)}</span><b>${escapeHtml(task.priority)}</b></div>`).join("")
    : "No tasks scheduled";
  const completedCount = state.tasks.filter((task) => task.complete).length;
  const progress = state.tasks.length ? Math.round((completedCount / state.tasks.length) * 100) : 0;
  document.querySelector("#task-progress").textContent =
    `${completedCount} of ${state.tasks.length} tasks completed · ${progress}%`;

  document.querySelectorAll("[data-task-toggle]").forEach((button) => button.addEventListener("click", () => toggleTask(button.dataset.taskToggle)));
  document.querySelectorAll("[data-task-delete]").forEach((button) => button.addEventListener("click", () => deleteTask(button.dataset.taskDelete)));
}
renderTasks();

document.querySelectorAll("[data-task-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    taskFilter = button.dataset.taskFilter;
    document.querySelectorAll("[data-task-filter]").forEach((tab) =>
      tab.classList.toggle("active", tab === button)
    );
    renderTasks();
  });
});

const reminderForm = document.querySelector("#reminder-form");
const reminderList = document.querySelector("#reminder-list");
const reminderTitle = document.querySelector("#reminder-title");
const reminderDate = document.querySelector("#reminder-date");
const reminderTime = document.querySelector("#reminder-time");

reminderDate.value = taskDate.value;

reminderForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!reminderTitle.value.trim()) return;
  state.reminders.push({
    id: uid(),
    title: reminderTitle.value.trim(),
    date: reminderDate.value,
    time: reminderTime.value,
  });
  reminderTitle.value = "";
  reminderTime.value = "";
  saveData();
  renderReminders();
});

function deleteReminder(id) {
  state.reminders = state.reminders.filter((item) => item.id !== id);
  state.alarmedReminders = state.alarmedReminders.filter((reminderId) => reminderId !== id);
  saveData();
  renderReminders();
}

function renderReminders() {
  const sorted = [...state.reminders].sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  reminderList.innerHTML = sorted.length ? sorted.map((reminder) => `
    <div class="data-item">
      <span class="item-check" aria-hidden="true">◷</span>
      <span class="item-title">${escapeHtml(reminder.title)}</span>
      <span class="item-meta">${formatDate(reminder.date)} · ${escapeHtml(reminder.time)}</span>
      <button class="delete-button" type="button" aria-label="Delete reminder" data-reminder-delete="${reminder.id}">×</button>
    </div>`).join("") : '<p class="empty-list">No reminders added yet.</p>';

  document.querySelector("#home-reminders").innerHTML = sorted.length
    ? sorted.slice(0, 4).map((reminder) => `<div class="mini-item"><span>${escapeHtml(reminder.title)}</span><b>${escapeHtml(reminder.time)}</b></div>`).join("")
    : "No reminders scheduled";
  document.querySelectorAll("[data-reminder-delete]").forEach((button) => button.addEventListener("click", () => deleteReminder(button.dataset.reminderDelete)));
}
renderReminders();

let reminderAudioContext = null;
let reminderAlarmEnabled = state.settings.reminderAlarmEnabled === true;

function getReminderAudioContext() {
  if (!reminderAudioContext) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    reminderAudioContext = new AudioContext();
  }
  if (reminderAudioContext.state === "suspended") reminderAudioContext.resume();
  return reminderAudioContext;
}

function playReminderBeep(repeatCount = 3) {
  const context = getReminderAudioContext();
  if (!context) {
    const status = document.querySelector("#reminder-alarm-status");
    if (status) status.textContent = "Alarm sound unsupported in this browser";
    return false;
  }

  for (let i = 0; i < repeatCount; i += 1) {
    const start = context.currentTime + i * 0.28;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(i % 2 === 0 ? 880 : 660, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.19);
  }
  return true;
}

function updateReminderAlarmStatus() {
  const status = document.querySelector("#reminder-alarm-status");
  status.textContent = reminderAlarmEnabled ? "Alarm enabled" : "Alarm not enabled";
}

async function enableReminderAlarm() {
  const audioStarted = playReminderBeep(1);
  reminderAlarmEnabled = true;
  state.settings.reminderAlarmEnabled = true;

  if ("Notification" in window && Notification.permission === "default") {
    await Notification.requestPermission();
  }

  saveData();
  const status = document.querySelector("#reminder-alarm-status");
  status.textContent = audioStarted ? "Alarm enabled" : "Alarm sound unsupported";
}

document.querySelector("#enable-reminder-sound").addEventListener("click", enableReminderAlarm);
document.querySelector("#test-reminder-alarm").addEventListener("click", () => {
  const played = playReminderBeep();
  document.querySelector("#reminder-alarm-status").textContent =
    played ? "Test alarm played" : "Alarm sound unsupported";
});
updateReminderAlarmStatus();

function reminderDueTime(reminder) {
  if (!reminder.date || !reminder.time) return null;
  return new Date(`${reminder.date}T${reminder.time}:00`);
}

function checkReminders() {
  const now = new Date();

  state.reminders.forEach((reminder) => {
    const dueTime = reminderDueTime(reminder);
    if (!dueTime) return;

    const millisecondsLate = now.getTime() - dueTime.getTime();
    if (millisecondsLate >= 0 && millisecondsLate < 24 * 60 * 60 * 1000 && !state.alarmedReminders.includes(reminder.id)) {
      state.alarmedReminders.push(reminder.id);
      addNotification(`Reminder: ${reminder.title}`, "Reminders");

      if (reminderAlarmEnabled) {
        playReminderBeep();
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("AURA Reminder", { body: reminder.title, tag: reminder.id });
        }
      }
    }
  });
}

window.setInterval(checkReminders, 1000);
checkReminders();

const chatHistory = document.querySelector("#chat-history");
const chatForm = document.querySelector("#chat-form");
const chatInput = document.querySelector("#chat-input");
const micButton = document.querySelector("#mic-button");
const speechToggle = document.querySelector("#speech-toggle");
const speechLanguage = document.querySelector("#speech-language");
const voiceStatus = document.querySelector("#voice-status");
let chatBusy = false;

function speak(text) {
  if (!speechToggle.checked) return;
  if (nativeBridge && nativeBridge.speak) { nativeBridge.speak(text, speechLanguage.value); return; }
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLanguage.value;
    window.speechSynthesis.speak(utterance);
  } catch (error) {
    console.warn("AURA: text-to-speech failed", error);
  }
}

function renderChat(pending = false) {
  let html = state.messages.length
    ? state.messages.map((message) => `<div class="message ${message.role === "user" ? "user" : "assistant"}">${escapeHtml(message.text)}</div>`).join("")
    : '<div class="message assistant">Hello. I am AURA. I can navigate the dashboard, manage your tasks and reminders, and answer questions.</div>';
  if (pending) html += '<div class="message assistant typing">AURA is thinking…</div>';
  chatHistory.innerHTML = html;
  chatHistory.scrollTop = chatHistory.scrollHeight;
}
renderChat();

function trimMessages() {
  if (state.messages.length > 50) state.messages = state.messages.slice(-50);
}

// A message from AURA itself (status, errors). It is never sent to Gemini as if the user had typed it.
function addAssistantMessage(text, speakIt = false) {
  state.messages.push({ role: "assistant", text, local: true });
  trimMessages();
  saveData();
  renderChat();
  if (speakIt) speak(text);
}

function backendBase() {
  const custom = (state.settings.backendUrl || "").trim().replace(/\/+$/, "");
  if (custom) return custom;
  return !IS_APP_ORIGIN && location.protocol.startsWith("http") ? location.origin : "";
}

function geminiHistory() {
  const history = state.messages
    .filter((message) => message.ai)
    .slice(-10)
    .map((message) => ({ role: message.role === "user" ? "user" : "model", parts: [{ text: message.text }] }));
  while (history.length && history[0].role !== "user") history.shift();
  return history;
}

async function readErrorDetail(response) {
  try {
    const data = await response.json();
    if (typeof data.detail === "string") return data.detail;
    if (data.error && data.error.message) return data.error.message;
  } catch (error) { /* not JSON */ }
  return "";
}

function describeGeminiError(status, detail, model) {
  if (status === 400 && /api key/i.test(detail)) return "Gemini rejected the API key. Check it in Settings → AI (Gemini).";
  if (status === 401 || status === 403) return "Gemini refused the request. Check that the API key in Settings is valid and allowed to use the Gemini API.";
  if (status === 404) return `Gemini does not know the model "${model}". Change the model name in Settings → AI (Gemini).`;
  if (status === 429) return "Gemini quota or rate limit reached. Wait a moment and try again.";
  if (status >= 500) return "Gemini is having problems right now. Try again shortly.";
  return `Gemini request failed (${status}). ${detail}`.trim();
}

async function askGemini(message) {
  const history = geminiHistory();
  const apiKey = (state.settings.geminiApiKey || "").trim();
  const base = backendBase();
  let backendProblem = "";

  if (base) {
    try {
      const response = await fetchWithTimeout(`${base}/api/gemini/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
      }, 35000);
      if (response.ok) {
        const data = await response.json();
        if (data.text) return data.text;
      }
      backendProblem = (await readErrorDetail(response)) || `AURA backend returned ${response.status}.`;
    } catch (error) {
      backendProblem = "The AURA backend could not be reached.";
    }
    if (!apiKey) throw new Error(backendProblem);
  }

  if (!apiKey) {
    throw new Error("To answer questions, add your Gemini API key in Settings → AI (Gemini), then tap Save settings.");
  }

  const model = (state.settings.geminiModel || GEMINI_DEFAULT_MODEL).trim();
  let response;
  try {
    response = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: AURA_PERSONA }] },
          contents: [...history, { role: "user", parts: [{ text: message }] }],
        }),
      },
      30000
    );
  } catch (error) {
    throw new Error(error.name === "AbortError"
      ? "Gemini took too long to answer. Try again."
      : "Could not reach Gemini. Check your internet connection (the phone must not be limited to the robot's Wi-Fi).");
  }
  if (!response.ok) throw new Error(describeGeminiError(response.status, await readErrorDetail(response), model));

  const data = await response.json();
  const text = ((data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [])
    .map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini did not return an answer (it may have been blocked). Try rephrasing.");
  return text;
}

// Commands AURA handles itself. Returns the reply, or null when the message should go to Gemini.
function handleLocalCommand(command) {
  const lower = command.toLowerCase().replace(/[.!?]+$/g, "").trim();
  if (/^(hello|hi|hey)( aura)?$/.test(lower)) return "Hello. How can I help you?";
  if (lower.includes("what can you do")) return "I can open dashboard sections, show the time, manage tasks and reminders, use the robot controls, and answer general questions with Gemini.";
  if (lower.includes("open robot control")) { openSection("control"); return "Opening Robot Control."; }
  if (lower.includes("open camera")) { openSection("camera"); return "Opening Camera and Vision."; }
  if (lower.includes("open planner") || lower.includes("open my tasks") || lower.includes("open tasks")) { openSection("planner"); return "Opening your personal planner."; }
  if (lower.includes("open reminder")) { openSection("reminders"); return "Opening Reminders."; }
  if (lower.includes("start follow")) { openSection("follow"); return "Follow Me is not yet available. It will require tested person detection and safe robot control."; }
  if (lower.includes("come to me")) { openSection("come"); return "Come to Me is not yet available. Voice command reception is open, but room navigation is not implemented."; }
  if (/^(please )?(emergency )?stop( the)?( robot)?$/.test(lower)) { setPreviewCommand("stop"); return "Stop command sent."; }
  if (/^(what('s| is) the time|what time is it|current time|time now)$/.test(lower)) {
    return `It is ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date())}.`;
  }
  if (lower.includes("robot status")) { openSection("status"); return "Opening Robot Status."; }
  return null;
}

async function processCommand(text) {
  const command = text.trim();
  if (!command || chatBusy) return;
  const userMessage = { role: "user", text: command };
  state.messages.push(userMessage);

  const localReply = handleLocalCommand(command);
  if (localReply !== null) {
    state.messages.push({ role: "assistant", text: localReply, local: true });
    trimMessages();
    saveData();
    renderChat();
    speak(localReply);
    return;
  }

  chatBusy = true;
  renderChat(true);
  let reply;
  try {
    const answer = await askGemini(command);
    userMessage.ai = true;
    reply = { role: "assistant", text: answer, ai: true };
  } catch (error) {
    reply = { role: "assistant", text: error.message || "Something went wrong while asking Gemini.", local: true, error: true };
  } finally {
    chatBusy = false;
  }
  state.messages.push(reply);
  trimMessages();
  saveData();
  renderChat();
  speak(reply.text);
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = chatInput.value;
  if (!text.trim() || chatBusy) return;
  chatInput.value = "";
  processCommand(text);
});

document.querySelectorAll("[data-command]").forEach((button) => {
  button.addEventListener("click", () => processCommand(button.dataset.command));
});
document.querySelector("#clear-chat").addEventListener("click", () => {
  state.messages = [];
  saveData();
  renderChat();
});

// ---- voice input: native Android recogniser inside the app, Web Speech API in a normal browser
const BrowserRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = false;
let browserRecognition = null;

function nativeSpeechAvailable() {
  try { return !!(nativeBridge && nativeBridge.isSpeechAvailable()); } catch (error) { return false; }
}

function setListening(on) {
  listening = on;
  micButton.classList.toggle("listening", on);
}

function voiceFail(details) {
  setListening(false);
  voiceStatus.textContent = `Voice status: ${details}`;
}

function voiceResult(transcript) {
  setListening(false);
  voiceStatus.textContent = "Voice status: speech received.";
  processCommand(transcript);
}

function speechErrorMessage(code) {
  switch (code) {
    case "not-allowed": return "microphone permission was denied. Allow it in Android Settings → Apps → AURA → Permissions.";
    case "no-speech": return "no speech was detected. Tap the microphone and try again.";
    case "network": return "the speech service could not connect. Check your internet connection.";
    case "busy": return "the speech service is busy. Try again in a moment.";
    case "audio": return "the microphone could not be used. Close other apps that use it and try again.";
    case "unavailable": return "no speech-recognition service is installed. Install or enable the Google app.";
    default: return `speech recognition failed (${code}).`;
  }
}

window.auraNativeSpeech = {
  onReady() { voiceStatus.textContent = "Voice status: listening…"; },
  onResult(transcript) { voiceResult(transcript); },
  onError(code) { voiceFail(speechErrorMessage(code)); },
};

function getBrowserRecognition() {
  if (browserRecognition) return browserRecognition;
  browserRecognition = new BrowserRecognition();
  browserRecognition.continuous = false;
  browserRecognition.interimResults = false;
  browserRecognition.addEventListener("result", (event) => voiceResult(event.results[0][0].transcript));
  browserRecognition.addEventListener("end", () => setListening(false));
  browserRecognition.addEventListener("error", (event) => {
    if (event.error === "aborted") { setListening(false); return; }
    voiceFail(speechErrorMessage(event.error === "service-not-allowed" ? "not-allowed" : event.error));
  });
  return browserRecognition;
}

function startVoice() {
  if (nativeBridge && nativeSpeechAvailable()) {
    setListening(true);
    voiceStatus.textContent = "Voice status: starting…";
    nativeBridge.startListening(speechLanguage.value);
    return;
  }
  if (nativeBridge) { voiceFail(speechErrorMessage("unavailable")); return; }
  if (!BrowserRecognition) { voiceFail("unsupported. Use the AURA app, or Chrome / Edge."); return; }
  if (!window.isSecureContext) { voiceFail("blocked. Open AURA over HTTPS or localhost."); return; }
  try {
    const recognition = getBrowserRecognition();
    recognition.lang = speechLanguage.value;
    setListening(true);
    voiceStatus.textContent = "Voice status: listening…";
    recognition.start();
  } catch (error) {
    voiceFail("recognition could not start. Check microphone permission and try again.");
  }
}

function stopVoice() {
  setListening(false);
  if (nativeBridge) { try { nativeBridge.stopListening(); } catch (error) { /* ignore */ } }
  else if (browserRecognition) { try { browserRecognition.stop(); } catch (error) { /* ignore */ } }
  voiceStatus.textContent = "Voice status: stopped.";
}

micButton.addEventListener("click", () => (listening ? stopVoice() : startVoice()));

if (nativeBridge) {
  voiceStatus.textContent = nativeSpeechAvailable()
    ? "Voice status: ready. Tap the microphone and speak."
    : `Voice status: ${speechErrorMessage("unavailable")}`;
} else if (BrowserRecognition) {
  voiceStatus.textContent = window.isSecureContext
    ? "Voice status: ready. Tap the microphone and allow permission."
    : "Voice status: blocked. Open AURA over HTTPS or localhost.";
} else {
  voiceStatus.textContent = "Voice status: unsupported. Use the AURA app, or Chrome / Edge on a secure page.";
}

// ---- robot HTTP: native bridge in the app (no CORS, forced over Wi-Fi), plain fetch in a browser
const nativeHttpPending = {};
let nativeHttpCounter = 0;
window.auraNativeHttp = (id, status, body) => {
  const pending = nativeHttpPending[id];
  if (!pending) return;
  delete nativeHttpPending[id];
  if (status === 0) pending.reject(new Error(body || "network error"));
  else pending.resolve({ ok: status >= 200 && status < 300, status, text: body });
};

function robotBaseUrl() {
  const address = (state.settings.robotAddress || "192.168.4.1").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return `http://${address}`;
}

function robotHttp(method, path, body, timeoutMs = 2000) {
  const url = robotBaseUrl() + path;
  if (nativeBridge && nativeBridge.httpRequest) {
    return new Promise((resolve, reject) => {
      const id = String(++nativeHttpCounter);
      const timer = window.setTimeout(() => {
        delete nativeHttpPending[id];
        reject(new Error("timeout"));
      }, timeoutMs + 2000);
      nativeHttpPending[id] = {
        resolve: (value) => { window.clearTimeout(timer); resolve(value); },
        reject: (error) => { window.clearTimeout(timer); reject(error); },
      };
      nativeBridge.httpRequest(id, method, url, body ? JSON.stringify(body) : "", timeoutMs);
    });
  }
  return fetchWithTimeout(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }, timeoutMs).then(async (response) => ({ ok: response.ok, status: response.status, text: await response.text() }));
}

async function sendRobotCommand(command) {
  const path = { forward: "/F", reverse: "/B", left: "/L", right: "/R", stop: "/S" }[command] || "/S";
  const response = await robotHttp("GET", path);
  if (!response.ok) throw new Error(`ESP8266 answered ${response.status}`);
  return "ESP8266";
}

async function setPreviewCommand(command) {
  const labels = { forward: "Forward", left: "Left", right: "Right", reverse: "Reverse", stop: "Stopped", emergency: "Emergency stop" };
  const label = labels[command] || "Stopped";
  if (command === "emergency") command = "stop";
  document.querySelectorAll("#command-state").forEach((element) => element.textContent = `Preview: ${label.toLowerCase()}`);

  window.clearTimeout(window.auraPreviewTimer);
  if (command !== "stop") {
    window.auraPreviewTimer = window.setTimeout(() => setPreviewCommand("stop"), 3000);
  }

  try {
    const via = await sendRobotCommand(command);
    document.querySelectorAll("#command-state").forEach((element) => element.textContent = `${label} · ${via}`);
  } catch (error) {
    document.querySelectorAll("#command-state").forEach((element) =>
      element.textContent = `Preview only · robot offline`
    );
  }
}
document.querySelectorAll("[data-preview-command]").forEach((button) => {
  button.addEventListener("click", () => setPreviewCommand(button.dataset.previewCommand));
});

const robotAddress = document.querySelector("#robot-address");
const settingsRobotAddress = document.querySelector("#settings-robot-address");
const settingsGeminiKey = document.querySelector("#settings-gemini-key");
const settingsGeminiModel = document.querySelector("#settings-gemini-model");
const settingsBackendUrl = document.querySelector("#settings-backend-url");
robotAddress.value = state.settings.robotAddress || "192.168.4.1";
settingsRobotAddress.value = state.settings.robotAddress || "192.168.4.1";
settingsGeminiKey.value = state.settings.geminiApiKey || "";
settingsGeminiModel.value = state.settings.geminiModel || "";
settingsBackendUrl.value = state.settings.backendUrl || "";
speechToggle.checked = state.settings.speechEnabled !== false;
speechLanguage.value = state.settings.speechLanguage || "en-IN";

robotAddress.addEventListener("change", () => {
  state.settings.robotAddress = robotAddress.value.trim();
  settingsRobotAddress.value = robotAddress.value;
  saveData();
});
document.querySelector("#save-settings").addEventListener("click", () => {
  state.settings.robotAddress = settingsRobotAddress.value.trim();
  state.settings.geminiApiKey = settingsGeminiKey.value.trim();
  state.settings.geminiModel = settingsGeminiModel.value.trim();
  state.settings.backendUrl = settingsBackendUrl.value.trim();
  state.settings.speechEnabled = speechToggle.checked;
  state.settings.speechLanguage = speechLanguage.value;
  robotAddress.value = settingsRobotAddress.value;
  const saved = saveData();
  addAssistantMessage(saved ? "Settings saved on this device." : "Settings could not be saved (device storage is full or blocked).");
  updateRobotStatus();
});
speechToggle.addEventListener("change", () => {
  state.settings.speechEnabled = speechToggle.checked;
  saveData();
});
speechLanguage.addEventListener("change", () => {
  state.settings.speechLanguage = speechLanguage.value;
  saveData();
});

const cameraPreview = document.querySelector("#camera-preview");
const cameraPlaceholder = document.querySelector("#camera-placeholder");
const cameraStatus = document.querySelector("#camera-status");
let cameraStream = null;

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraStatus.textContent = "Not available";
    cameraPlaceholder.querySelector("p").textContent = "Camera access is not available in this context.";
    return;
  }
  if (cameraStream) return;
  try {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: window.auraFacing || "environment" }, audio: false });
    } catch (error) {
      if (error.name === "NotAllowedError" || error.name === "SecurityError") throw error;
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    cameraPreview.srcObject = cameraStream;
    cameraPreview.classList.add("active");
    cameraPlaceholder.classList.add("hidden");
    cameraStatus.textContent = "Active";
  } catch (error) {
    cameraStatus.textContent = error.name === "NotFoundError" ? "No camera" : "Permission denied";
    cameraPlaceholder.classList.remove("hidden");
    cameraPlaceholder.querySelector("p").textContent = error.name === "NotFoundError"
      ? "No camera was found on this device."
      : "Camera permission was not granted. Allow it in Android Settings → Apps → AURA → Permissions.";
  }
}

function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraPreview.srcObject = null;
  cameraPreview.classList.remove("active");
  cameraPlaceholder.classList.remove("hidden");
  cameraStatus.textContent = "Preview";
}

document.querySelector("#start-camera").addEventListener("click", startCamera);
document.querySelector("#stop-camera").addEventListener("click", stopCamera);

// ---- gallery (photos only; stored as small JPEGs in local storage)
const galleryGrid = document.querySelector("#gallery-grid");
const gallerySearch = document.querySelector("#gallery-search");
const galleryFile = document.querySelector("#gallery-file");
let galleryFilter = "photos";

function imageToDataUrl(source, width, height) {
  const scale = Math.min(1, 960 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.7);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try { resolve(imageToDataUrl(image, image.naturalWidth, image.naturalHeight)); }
      catch (error) { reject(error); }
      finally { URL.revokeObjectURL(url); }
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read image")); };
    image.src = url;
  });
}

function addPhoto(dataUrl, name) {
  const item = { id: uid(), name, type: "photo", dataUrl, createdAt: new Date().toISOString() };
  state.gallery.unshift(item);
  state.gallery = state.gallery.slice(0, 40);
  let saved = saveData();
  while (!saved && state.gallery.length > 0) { state.gallery.pop(); saved = saveData(); }  // storage full: drop the oldest
  const kept = state.gallery.some((photo) => photo.id === item.id);
  addNotification(kept ? `Photo saved: ${name}` : "Photo could not be saved: device storage is full.", "Camera");
  renderGallery();
  return kept;
}

function renderGallery() {
  if (galleryFilter === "videos") {
    galleryGrid.classList.add("empty-list");
    galleryGrid.textContent = "Video saving is not supported yet.";
    return;
  }
  const query = gallerySearch.value.trim().toLowerCase();
  const photos = state.gallery
    .filter((item) => typeof item.dataUrl === "string" && item.dataUrl.startsWith("data:image/"))
    .filter((item) => (item.name || "").toLowerCase().includes(query))
    .sort((a, b) => `${b.createdAt}`.localeCompare(`${a.createdAt}`));
  galleryGrid.classList.toggle("empty-list", !photos.length);
  galleryGrid.innerHTML = photos.length
    ? photos.map((item) => `
      <figure class="gallery-item">
        <img src="${item.dataUrl}" alt="${escapeHtml(item.name || "Photo")}">
        <button class="delete-button gallery-delete" type="button" aria-label="Delete photo" data-gallery-delete="${escapeHtml(item.id)}">×</button>
      </figure>`).join("")
    : (query ? "No photos match your search." : "No saved media in this browser.");
  galleryGrid.querySelectorAll("[data-gallery-delete]").forEach((button) => {
    button.addEventListener("click", () => {
      state.gallery = state.gallery.filter((item) => item.id !== button.dataset.galleryDelete);
      saveData();
      renderGallery();
    });
  });
}

document.querySelectorAll("[data-gallery-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    galleryFilter = button.dataset.galleryFilter;
    document.querySelectorAll("[data-gallery-filter]").forEach((tab) => tab.classList.toggle("active", tab === button));
    renderGallery();
  });
});
gallerySearch.addEventListener("input", renderGallery);
galleryFile.addEventListener("change", async () => {
  for (const file of Array.from(galleryFile.files || [])) {
    if (!file.type.startsWith("image/")) continue;
    try { addPhoto(await fileToDataUrl(file), file.name || "Photo"); }
    catch (error) { addNotification(`Could not add ${file.name || "photo"}.`, "Camera"); }
  }
  galleryFile.value = "";
});

document.querySelector("#take-photo").addEventListener("click", () => {
  if (!cameraStream || !cameraPreview.videoWidth) {
    cameraStatus.textContent = "Start the camera first";
    return;
  }
  const stamp = new Date().toLocaleString();
  addPhoto(imageToDataUrl(cameraPreview, cameraPreview.videoWidth, cameraPreview.videoHeight), `Photo ${stamp}`);
  cameraStatus.textContent = "Photo saved";
  window.setTimeout(() => { if (cameraStream) cameraStatus.textContent = "Active"; }, 1500);
});
renderGallery();

document.querySelector("#follow-start").addEventListener("click", () => processCommand("Start Follow Me"));
document.querySelector("#follow-stop").addEventListener("click", () => processCommand("Stop the robot"));

const audioFile = document.querySelector("#audio-file");
const audioPlayer = document.querySelector("#audio-player");
audioFile.addEventListener("change", () => {
  const file = audioFile.files[0];
  if (!file) return;
  audioPlayer.src = URL.createObjectURL(file);
  document.querySelector("#track-name").textContent = file.name;
});

function renderNotifications() {
  const list = document.querySelector("#notification-list");
  if (!list) return;
  const search = (document.querySelector("#notification-search")?.value || "").toLowerCase();
  const category = document.querySelector("#notification-filter")?.value || "All";
  const notifications = [...state.notifications]
    .filter((item) => category === "All" || item.category === category)
    .filter((item) => item.text.toLowerCase().includes(search))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  list.innerHTML = notifications.length ? notifications.map((item) => `
    <div class="notification-item${item.read ? "" : " unread"}">
      <span class="notification-dot"></span>
      <div><strong>${escapeHtml(item.text)}</strong><div class="notification-meta">${escapeHtml(item.category)} · ${new Date(item.createdAt).toLocaleString()}</div></div>
      <button class="text-button" type="button" data-notification-read="${item.id}">${item.read ? "Mark unread" : "Mark read"}</button>
    </div>`).join("") : '<p class="empty-list">No notifications.</p>';
  document.querySelectorAll("[data-notification-read]").forEach((button) => {
    button.addEventListener("click", () => {
      const item = state.notifications.find((notification) => notification.id === button.dataset.notificationRead);
      if (item) item.read = !item.read;
      saveData();
      renderNotifications();
    });
  });
}

function addNotification(text, category = "System") {
  state.notifications.unshift({
    id: uid(),
    text,
    category,
    read: false,
    createdAt: new Date().toISOString(),
  });
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  state.notifications = state.notifications.filter((item) => new Date(item.createdAt).getTime() >= cutoff);
  saveData();
  renderNotifications();
}

document.querySelector("#notification-search")?.addEventListener("input", renderNotifications);
document.querySelector("#notification-filter")?.addEventListener("change", renderNotifications);
document.querySelector("#mark-all-notifications")?.addEventListener("click", () => {
  state.notifications.forEach((item) => { item.read = true; });
  saveData();
  renderNotifications();
});
document.querySelector("#clear-notifications")?.addEventListener("click", () => {
  if (!confirm("Clear all notification history?")) return;
  state.notifications = [];
  saveData();
  renderNotifications();
});
renderNotifications();

let robotPolling = false;
let lastRobotState = null;

function setRobotState(label) {
  const dashboardStatus = document.querySelector("#dashboard-robot-status");
  const espStatus = document.querySelector("#esp-status");
  if (dashboardStatus) dashboardStatus.textContent = label;
  if (espStatus) espStatus.textContent = label;
  if (lastRobotState !== null && lastRobotState !== label && (label === "Connected" || lastRobotState === "Connected")) {
    addNotification(label === "Connected" ? "Robot connected." : "Robot connection lost.", "Robot");
  }
  lastRobotState = label;
}

async function updateRobotStatus() {
  if (robotPolling || document.hidden) return;
  robotPolling = true;
  try {
    const base = backendBase();
    if (base) {
      try {
        const response = await fetchWithTimeout(`${base}/api/robot/status`, {}, 2500);
        if (response.ok) {
          const data = await response.json();
          if (data.connected) { setRobotState("Connected"); return; }
        }
      } catch (error) { /* try the robot directly */ }
    }
    const response = await robotHttp("GET", "/status", null, 2000);
    setRobotState(response.ok ? "Connected" : "Offline");
  } catch (error) {
    setRobotState("Offline");
  } finally {
    robotPolling = false;
  }
}

function updateInternetStatus() {
  const status = document.querySelector("#dashboard-internet-status");
  if (status) status.textContent = navigator.onLine ? "Online" : "Offline";
}
window.addEventListener("online", updateInternetStatus);
window.addEventListener("offline", updateInternetStatus);
updateInternetStatus();
updateRobotStatus();
window.setInterval(updateRobotStatus, 5000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) updateRobotStatus(); });

window.addEventListener("beforeunload", stopCamera);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {
      // Offline shell registration is optional when the app is running as a packaged WebView.
    });
  });
}
