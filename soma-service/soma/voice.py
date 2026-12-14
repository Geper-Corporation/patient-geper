"""
SOMA's ears and voice for the patient portal, on GEPER's own speech services (GEPER soma-chatbot/voice_services):

    SOMA_STT_URL       speech-to-text (faster-whisper), for example http://soma-stt:9001   -> POST /transcribe (WAV body), GET /health
    SOMA_TTS_URL_VED   Ved's voice (Chatterbox, cloned from Ved's sample), for example http://soma-tts-ved:9002 -> POST /speak
    SOMA_TTS_URL_IRA   Ira's voice, the same service started with Ira's sample

A patient's voice is health data, so these services must be on this computer or on a host named in SOMA_VOICE_ALLOWED_HOSTS
(comma-separated), which must be a server approved for patient data. Audio and text are passed through and never stored or logged.
Standard library only.
"""

from __future__ import annotations

import io
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import wave
from typing import Dict, Optional

LANGUAGES = ("en", "hi")
VOICES = ("ved", "ira")
MAX_AUDIO_BYTES = 4 * 1024 * 1024  # about two minutes of 16 kHz mono 16-bit audio
MAX_SPEECH_CHARS = 600
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


class VoiceError(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


def is_wav(data: bytes) -> bool:
    return len(data) > 44 and data[:4] == b"RIFF" and data[8:12] == b"WAVE"


def checked_url(url: str, name: str) -> str:
    """Refuse a speech service that is not on this computer or on an approved host."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise SystemExit(f"{name} must be an http or https address.")
    allowed = {h.strip().lower() for h in os.environ.get("SOMA_VOICE_ALLOWED_HOSTS", "").split(",") if h.strip()}
    if parts.hostname.lower() not in LOOPBACK | allowed:
        raise SystemExit(f"{name} points to {parts.hostname}. A patient's voice is health data: add it to SOMA_VOICE_ALLOWED_HOSTS only if that server is approved for patient data.")
    return url.rstrip("/")


def timings(text: str, wav: bytes) -> Dict[str, list]:
    """Word start times and lengths in milliseconds, shared out over the recording by each word's length (the face's lips follow them)."""
    with wave.open(io.BytesIO(wav), "rb") as f:
        total = f.getnframes() * 1000.0 / f.getframerate()
    words = text.split()
    weights = [len(w) + 1 for w in words]
    scale = total / max(1, sum(weights))
    wtimes, wdurations, at = [], [], 0.0
    for weight in weights:
        wtimes.append(round(at))
        wdurations.append(round(weight * scale))
        at += weight * scale
    return {"words": words, "wtimes": wtimes, "wdurations": wdurations}


class Voice:
    """Client for the speech services. Either part may be absent: the portal then simply does not offer it."""

    def __init__(self, stt_url: Optional[str] = None, tts_urls: Optional[Dict[str, str]] = None):
        self.stt_url = checked_url(stt_url, "SOMA_STT_URL") if stt_url else None
        self.tts_urls = {v: checked_url(u, f"SOMA_TTS_URL_{v.upper()}") for v, u in (tts_urls or {}).items() if u}
        # never send a patient's voice through a proxy the computer happens to have set
        self._open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open

    @classmethod
    def from_env(cls) -> "Voice":
        return cls(
            os.environ.get("SOMA_STT_URL", "").strip() or None,
            {v: os.environ.get(f"SOMA_TTS_URL_{v.upper()}", "").strip() for v in VOICES},
        )

    def _healthy(self, url: Optional[str]) -> bool:
        if not url:
            return False
        try:
            with self._open(url + "/health", timeout=5) as answer:
                return answer.status == 200
        except (OSError, ValueError):
            return False

    def status(self) -> Dict[str, object]:
        return {"listening": self._healthy(self.stt_url), "voices": [v for v, u in self.tts_urls.items() if self._healthy(u)]}

    def listen(self, audio: bytes, lang: str) -> str:
        if not self.stt_url:
            raise VoiceError(503, "listening_not_available")
        if len(audio) > MAX_AUDIO_BYTES:
            raise VoiceError(413, "audio_too_long")
        if not is_wav(audio):
            raise VoiceError(400, "audio_invalid")
        query = f"?language={lang}" if lang in LANGUAGES else ""
        request = urllib.request.Request(self.stt_url + "/transcribe" + query, data=audio, headers={"Content-Type": "audio/wav"})
        try:
            with self._open(request, timeout=90) as answer:
                return str(json.load(answer).get("text", "")).strip()
        except (OSError, ValueError, AttributeError):
            raise VoiceError(503, "listening_unavailable") from None

    def speak(self, text: str, voice: str, lang: str) -> Dict[str, object]:
        url = self.tts_urls.get(voice)
        if not url:
            raise VoiceError(503, "voice_not_available")
        body = json.dumps({"text": text, "language": lang if lang in LANGUAGES else "en"}).encode()
        request = urllib.request.Request(url + "/speak", data=body, headers={"Content-Type": "application/json"})
        try:
            with self._open(request, timeout=180) as answer:
                wav = answer.read()
        except (OSError, ValueError):
            raise VoiceError(503, "voice_unavailable") from None
        if not is_wav(wav):
            raise VoiceError(503, "voice_unavailable")
        import base64

        return {"audio": base64.b64encode(wav).decode("ascii"), **timings(text, wav)}
