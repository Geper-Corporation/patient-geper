"""Speech and the two small model routes, with the speech services and the model replaced by fakes."""

import base64
import io
import wave

import pytest
from fastapi.testclient import TestClient

from soma.app import create_app
from soma.voice import Voice, VoiceError, checked_url, timings
from tests.test_soma import ALICE, records


def wav(seconds=1.0, rate=16000):
    out = io.BytesIO()
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(b"\0\0" * int(rate * seconds))
    return out.getvalue()


class FakeVoice(Voice):
    def __init__(self, listening=True, voices=("ved", "ira")):
        self.heard, self.said = [], []
        self._listening, self._voices = listening, voices

    def status(self):
        return {"listening": self._listening, "voices": list(self._voices)}

    def listen(self, audio, lang):
        if not self._listening:
            raise VoiceError(503, "listening_not_available")
        self.heard.append((audio, lang))
        return "where is my report"

    def speak(self, text, voice, lang):
        if voice not in self._voices:
            raise VoiceError(503, "voice_not_available")
        self.said.append((text, voice, lang))
        data = wav(2.0)
        return {"audio": base64.b64encode(data).decode(), **timings(text, data)}


def client(model=None, environment="production", voice=None):
    seen = []

    def recorder(system, text):
        seen.append((system, text))
        return model(system, text) if model else "An answer."

    return TestClient(create_app(records, recorder, environment, voice or FakeVoice())), seen


def test_status_says_what_can_be_offered():
    http, _ = client(voice=FakeVoice(listening=False, voices=("ira",)))
    assert http.get("/portal/soma/status", headers={"Cookie": ALICE}).json() == {"connected": True, "listening": False, "voices": ["ira"], "model": False}
    assert http.get("/portal/soma/status").status_code == 401


def test_listening_works_outside_development_for_a_signed_in_patient_only():
    voice = FakeVoice()
    http, seen = client(voice=voice)
    audio = base64.b64encode(wav()).decode()
    heard = http.post("/portal/soma/listen", json={"audio": audio, "lang": "hi"}, headers={"Cookie": ALICE})
    assert heard.status_code == 200 and heard.json() == {"text": "where is my report"}
    assert voice.heard[0][1] == "hi" and seen == []
    for headers in ({}, {"Cookie": "session=mallory"}):
        assert http.post("/portal/soma/listen", json={"audio": audio}, headers=headers).status_code == 401
    assert http.post("/portal/soma/listen", json={"audio": "not base64!"}, headers={"Cookie": ALICE}).status_code == 400
    other = http.post("/portal/soma/listen", json={"audio": audio}, headers={"Cookie": ALICE, "Origin": "https://elsewhere.example"})
    assert other.status_code == 403 and len(voice.heard) == 1


def test_speaking_returns_a_recording_the_face_can_play():
    voice = FakeVoice(voices=("ved",))
    http, _ = client(voice=voice)
    said = http.post("/portal/soma/speak", json={"text": "Your report is ready.", "voice": "ved"}, headers={"Cookie": ALICE})
    assert said.status_code == 200
    body = said.json()
    assert set(body) == {"audio", "words", "wtimes", "wdurations"} and body["words"] == ["Your", "report", "is", "ready."]
    assert body["wtimes"][0] == 0 and abs(sum(body["wdurations"]) - 2000) <= 4
    assert http.post("/portal/soma/speak", json={"text": "Hello", "voice": "ira"}, headers={"Cookie": ALICE}).json() == {"detail": "voice_not_available"}
    assert http.post("/portal/soma/speak", json={"text": "x" * 601, "voice": "ved"}, headers={"Cookie": ALICE}).status_code == 422
    assert http.post("/portal/soma/speak", json={"text": "नमस्ते", "voice": "ved"}, headers={"Cookie": ALICE}).status_code == 200
    assert voice.said[-1][2] == "hi"


def test_understand_only_ever_answers_from_the_fixed_list():
    for said, intent in (("booking", "booking"), ("Reports.", "reports"), ("I think you should cancel everything", "other")):
        http, _ = client(model=lambda _s, _t, said=said: said, environment="development")
        assert http.post("/portal/soma/understand", json={"text": "hm"}, headers={"Cookie": ALICE}).json() == {"intent": intent}


def test_explain_is_given_the_page_and_the_rules():
    http, seen = client(environment="development")
    answer = http.post("/portal/soma/explain", json={"question": "What is QC?", "page": "Test: Cardiac panel", "lang": "hi"}, headers={"Cookie": ALICE})
    assert answer.json() == {"answer": "An answer."}
    system, question = seen[0]
    assert question == "What is QC?" and "Cardiac panel" in system and "Hindi" in system and "must not" in system


def test_a_speech_service_off_this_computer_needs_approval(monkeypatch):
    monkeypatch.delenv("SOMA_VOICE_ALLOWED_HOSTS", raising=False)
    with pytest.raises(SystemExit):
        checked_url("http://speech.example.com:9001", "SOMA_STT_URL")
    monkeypatch.setenv("SOMA_VOICE_ALLOWED_HOSTS", "soma-stt")
    assert checked_url("http://soma-stt:9001/", "SOMA_STT_URL") == "http://soma-stt:9001"
