// Hands-free voice: "wake up Aura", "stop", "sleep Aura", and interrupting while Aura talks.
let handsFree = false, awake = false, turn = 0, spoken = "", spokeAt = 0, heardAt = 0, timer;
const handsButton = document.createElement("button");
handsButton.type = "button"; handsButton.className = "text-button";
const micStatus = document.createElement("p");
const home = document.querySelector("#home") || document.querySelector(".page-section");
home.prepend(handsButton, micStatus);
function showMic() {
  handsButton.textContent = handsFree ? "Turn hands-free off" : "Turn hands-free on";
  micStatus.textContent = !handsFree ? "Hands-free is off." : awake ? "Aura is listening. Say “sleep Aura” to pause." : "Aura is asleep. Say “wake up Aura”.";
}
function listen(delay = 300) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!handsFree || document.hidden) return;
    heardAt = Date.now(); nativeBridge.startListening(speechLanguage.value);
  }, delay);
}
function setHandsFree(on) {
  handsFree = on; awake = false; localStorage.setItem("aura_handsfree", on ? "1" : "");
  nativeBridge.keepAwake(on);
  if (on) listen(); else { clearTimeout(timer); nativeBridge.stopListening(); }
  showMic();
}
const plainSpeak = speak;
speak = (text) => { spoken = String(text).toLowerCase(); spokeAt = Date.now(); plainSpeak(text); };

// Ignore the phone hearing its own voice.
function isEcho(text) {
  if (nativeBridge.isSpeaking()) spokeAt = Date.now();
  if (Date.now() - spokeAt > 1500) return false;
  const words = text.split(/\s+/);
  return words.filter((w) => spoken.includes(w)).length / words.length >= 0.7;
}
const isStop = (t) => /^(aura )?(stop|stop it|stop talking|stop aura)$/.test(t);

function interrupt() { turn++; chatBusy = false; nativeBridge.stopSpeaking(); }

function heard(raw) {
  const text = raw.toLowerCase().replace(/[.,!?]/g, "").trim();
  if (!text || (!isStop(text) && isEcho(text))) return;
  const name = "(aura|ora|aurora|laura|ara)";
  if (new RegExp(`wake ?up ${name}`).test(text)) { interrupt(); awake = true; speak("Yes, I am listening."); }
  else if (!awake) return;
  else if (new RegExp(`sleep ${name}|${name} (go to )?sleep|go to sleep`).test(text)) { interrupt(); awake = false; speak("Going to sleep."); }
  else if (isStop(text)) {
    interrupt(); audioPlayer.pause(); renderChat();
    setPreviewCommand("stop").catch(() => {});
  } else { interrupt(); processCommand(raw); }
  showMic();
}

// Newest command wins: an older Gemini answer is thrown away.
processCommand = async (input) => {
  const command = input.trim();
  if (!command) return;
  const mine = ++turn;
  const userMessage = { role: "user", text: command };
  state.messages.push(userMessage);
  let answer = handleLocalCommand(command), reply;
  if (answer !== null) reply = { role: "assistant", text: answer, local: true };
  else {
    chatBusy = true; renderChat(true);
    try {
      answer = await askGemini(command);
      userMessage.ai = true; reply = { role: "assistant", text: answer, ai: true };
    } catch (error) {
      reply = { role: "assistant", text: error.message || "Gemini failed.", local: true, error: true };
    }
    if (mine !== turn) return;
    chatBusy = false;
  }
  state.messages.push(reply); trimMessages(); saveData(); renderChat(); speak(reply.text);
};

if (nativeBridge && nativeBridge.keepAwake) {
  const original = window.auraNativeSpeech || {};
  window.auraNativeSpeech = {
    onReady: (v) => { heardAt = Date.now(); if (!handsFree) original.onReady?.(v); },
    onPartial: (t) => {
      heardAt = Date.now();
      const p = t.toLowerCase().trim();
      if (handsFree && awake && nativeBridge.isSpeaking() && (isStop(p) || (p.split(/\s+/).length > 1 && !isEcho(p)))) nativeBridge.stopSpeaking();
    },
    onResult: (t) => { if (!handsFree) return original.onResult?.(t); setListening(false); heard(t); listen(); },
    onError: (e) => {
      if (!handsFree) return original.onError?.(e);
      setListening(false);
      if (e === "not-allowed" || e === "unavailable") { setHandsFree(false); micStatus.textContent = "Allow the microphone, then turn hands-free on."; }
      else listen(e === "busy" ? 1500 : 300);
    }
  };
  handsButton.onclick = () => setHandsFree(!handsFree);
  setInterval(() => { if (handsFree && Date.now() - heardAt > 12000) listen(0); }, 3000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) listen(); });
  setHandsFree(localStorage.getItem("aura_handsfree") === "1");
} else handsButton.hidden = micStatus.hidden = true;
