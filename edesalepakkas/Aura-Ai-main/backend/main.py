"""AURA backend (optional).

The Android app can talk to Gemini directly (Settings -> AI), so this server is
only needed if you want to keep the API key off the phone, or to open the
dashboard in a desktop browser.

Run:
    pip install -r requirements.txt
    set GEMINI_API_KEY=your-key        (PowerShell: $env:GEMINI_API_KEY="your-key")
    uvicorn main:app --host 0.0.0.0 --port 8080
"""
import os
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

DEFAULT_MODEL = "gemini-3.8-flash"
SYSTEM_PROMPT = (
    "You are AURA, a friendly AI assistant inside a robotic-assistant app. "
    "Answer clearly and briefly in plain text (no markdown tables). "
    "You cannot move the robot yourself; the app handles robot commands."
)

# The web app lives in the Android assets folder; serve it from there.
WEB_DIR = Path(
    os.getenv("AURA_WEB_DIR", Path(__file__).resolve().parent.parent / "app" / "src" / "main" / "assets")
)

# Set AURA_ALLOWED_ORIGINS to a comma list (or "*") to change who may call the API from a browser.
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "AURA_ALLOWED_ORIGINS",
        "https://appassets.androidplatform.net,http://localhost:8080,http://127.0.0.1:8080",
    ).split(",")
    if o.strip()
]

app = FastAPI(title="AURA Backend")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

# Only these files are served - nothing else in the folder is exposed.
WEB_FILES = {
    "/": ("index.html", "text/html"),
    "/index.html": ("index.html", "text/html"),
    "/styles.css": ("styles.css", "text/css"),
    "/app.js": ("app.js", "application/javascript"),
    "/service-worker.js": ("service-worker.js", "application/javascript"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
}


def _register_file(route: str, filename: str, media_type: str) -> None:
    def handler():
        path = WEB_DIR / filename
        if not path.is_file():
            raise HTTPException(status_code=404, detail=f"{filename} not found in {WEB_DIR}")
        return FileResponse(path, media_type=media_type)

    app.get(route, include_in_schema=False)(handler)


for _route, (_file, _type) in WEB_FILES.items():
    _register_file(_route, _file, _type)


class RobotCommand(BaseModel):
    command: str


class GeminiRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list[dict] = Field(default_factory=list)


def robot_url() -> str:
    return os.getenv("AURA_ROBOT_URL", "").rstrip("/")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "geminiConfigured": bool(os.getenv("GEMINI_API_KEY")),
        "model": os.getenv("GEMINI_MODEL", DEFAULT_MODEL),
        "robotConfigured": bool(robot_url()),
    }


@app.get("/api/robot/status")
async def robot_status():
    base_url = robot_url()
    if not base_url:
        return {
            "connected": False,
            "reason": "AURA_ROBOT_URL is not configured",
            "batterySupported": False,
            "servoSupported": False,
            "speedControlSupported": False,
        }
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            response = await client.get(f"{base_url}/status")
            response.raise_for_status()
            data = response.json() if response.content else {}
            data.setdefault("connected", True)
            return data
    except Exception:
        raise HTTPException(status_code=502, detail="ESP8266 is unreachable")


@app.post("/api/robot/move")
async def robot_move(payload: RobotCommand):
    command = payload.command.strip().lower()
    if command == "reverse":  # the UI says "reverse", the firmware says "backward"
        command = "backward"
    if command not in {"forward", "backward", "left", "right", "stop"}:
        raise HTTPException(status_code=400, detail="Invalid robot command")
    base_url = robot_url()
    if not base_url:
        raise HTTPException(status_code=503, detail="AURA_ROBOT_URL is not configured")
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            response = await client.post(f"{base_url}/move", json={"command": command})
            response.raise_for_status()
            return response.json() if response.content else {"ok": True}
    except Exception:
        raise HTTPException(status_code=502, detail="ESP8266 is unreachable")


def _clean_history(history: list[dict]) -> list[dict]:
    cleaned = []
    for item in history[-10:]:
        role = item.get("role")
        parts = item.get("parts")
        text = ""
        if isinstance(parts, list) and parts and isinstance(parts[0], dict):
            text = str(parts[0].get("text", ""))
        elif isinstance(item.get("text"), str):
            text = item["text"]
        if role in ("user", "model") and text.strip():
            cleaned.append({"role": role, "parts": [{"text": text[:4000]}]})
    while cleaned and cleaned[0]["role"] != "user":
        cleaned.pop(0)
    return cleaned


@app.post("/api/gemini/chat")
async def gemini_chat(payload: GeminiRequest):
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not set on the AURA backend")
    model = os.getenv("GEMINI_MODEL", DEFAULT_MODEL)
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    body = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": _clean_history(payload.history) + [{"role": "user", "parts": [{"text": payload.message}]}],
    }
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(url, json=body, headers={"x-goog-api-key": api_key})
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Gemini took too long to respond")
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Could not reach the Gemini API")

    if response.status_code != 200:
        try:
            message = response.json().get("error", {}).get("message", "")
        except Exception:
            message = ""
        raise HTTPException(
            status_code=502,
            detail=f"Gemini error {response.status_code} (model {model}): {message or 'request failed'}",
        )

    data = response.json()
    parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts).strip()
    if not text:
        raise HTTPException(status_code=502, detail="Gemini returned an empty answer")
    return {"text": text}
