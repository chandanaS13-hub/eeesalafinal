# AURA - Android app

AURA is a native Android shell (`MainActivity.java`) around a web dashboard in `app/src/main/assets/`
(`index.html`, `styles.css`, `app.js`). The page is served from `https://appassets.androidplatform.net`.

## First-time setup (needed for AI answers)
Open **Settings -> AI (Gemini)**, paste a Gemini API key from Google AI Studio and tap **Save settings**.
Model defaults to `gemini-3.8-flash`; change it there if Google retires it. The key is kept only on the phone.
Alternatively run the optional backend in `backend/` and put its address in **Backend URL**.

## What the native shell provides
- **Voice input**: Android `SpeechRecognizer` (the web Speech API does not work inside WebView).
- **Robot HTTP**: requests to the ESP8266 (`POST /move`, `GET /status`) are made natively, so WebView CORS rules
  do not block them, and they are sent over the phone's Wi-Fi even when that network has no internet.
  Only private-network addresses are allowed.
- Camera / microphone permission prompts, file chooser (single and multiple files), back-button handling,
  edge-to-edge layout (status bar, navigation bar and keyboard insets).

## Robot protocol the app expects
`POST http://<robot>/move` with `{"command":"forward|backward|left|right|stop"}` and `GET http://<robot>/status`
(any 2xx answer = connected). The firmware itself is not part of this repo.

## Not implemented
Follow Me, Come to Me, person detection, speed control (ENA/ENB not wired), background reminder alarms,
saving videos in the gallery.

## Build
Open the folder in Android Studio (JDK 17, SDK 35) or use GitHub Actions - see `BUILD_ONLINE.md`.
This source tree was changed without access to an Android SDK, so it has not been compiled or run on a device
by the author of these fixes; the web layer was tested in a headless browser.
