# AURA backend (optional)

Only needed to keep the Gemini key off the phone, to proxy robot commands, or to open the dashboard in a desktop browser.

```
pip install -r requirements.txt
# Windows PowerShell
$env:GEMINI_API_KEY = "your-key"
$env:AURA_ROBOT_URL = "http://192.168.4.1"      # optional
uvicorn main:app --host 0.0.0.0 --port 8080
```

Then open http://localhost:8080, or enter `http://<this-pc-ip>:8080` as **Backend URL** in the app's Settings.
Environment: `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.8-flash`), `AURA_ROBOT_URL`, `AURA_ALLOWED_ORIGINS`.
