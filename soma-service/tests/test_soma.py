"""The model is replaced by a recorder: these tests check who is let in and exactly what the model is given."""

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from soma.app import create_app

ALICE = "session=alice"
BOB = "session=bob"
ORDER = {"alice": "aaaaaaaa-1111-4111-8111-111111111111", "bob": "bbbbbbbb-2222-4222-8222-222222222222"}


def records(path, cookie):
    who = cookie.split("=")[1]
    if who not in ORDER:
        raise HTTPException(401, "not_signed_in")
    order = ORDER[who]
    first, second = f"{who}-rep1-secret-tail", f"{who}-rep2-secret-tail"
    return {
        "/portal/me": {"patient_id": f"{who}-id", "name": f"{who} Surname", "dob": "1990-01-01"},
        "/portal/me/tests": [{"order_id": order, "created_at": "2026-03-01T09:00:00Z", "cancelled_at": None, "stages": [{"stage": "qc", "state": "failed"}]}],
        "/portal/me/test-details": [{"order_id": order, "test_name": f"{who} panel"}],
        "/portal/me/reports": [
            {"report_id": first, "order_id": order, "released_at": "2026-03-10T09:00:00Z", "is_retracted": False},
            {"report_id": second, "order_id": order, "released_at": "2026-03-20T09:00:00Z", "is_retracted": False},
            {"status": "withdrawn", "report_id": f"{who}-gone", "released_at": "2026-02-01", "withdrawn_at": "2026-02-02", "notice": "x"},
        ],
        "/portal/me/trends": [{"report_id": first, "superseded_by_report_id": second}, {"report_id": second, "amends_report_id": first}],
    }[path]


def client(model=None, environment="development", voice=None):
    seen = []

    def recorder(system, question):
        seen.append((system, question))
        return "An answer."

    return TestClient(create_app(records, model or recorder, environment, voice)), seen


def test_outside_development_the_model_routes_refuse_and_the_model_is_never_called():
    for environment in ("", "production", "staging"):
        http, seen = client(environment=environment)
        for path, body in (("/portal/soma/ask", {"question": "hello"}), ("/portal/soma/understand", {"text": "hello"}),
                           ("/portal/soma/explain", {"question": "what is qc", "page": "", "lang": "en"})):
            refused = http.post(path, json=body, headers={"Cookie": ALICE})
            assert refused.status_code == 503 and refused.json() == {"detail": "model_not_enabled"}, path
        assert seen == []
        assert http.get("/portal/soma/status", headers={"Cookie": ALICE}).json()["model"] is False


def test_no_session_means_no_answer_and_no_model_call():
    http, seen = client()
    for headers in ({}, {"Cookie": "session=mallory"}):
        assert http.get("/portal/soma/status", headers=headers).status_code == 401
        assert http.post("/portal/soma/ask", json={"question": "hello"}, headers=headers).status_code == 401
    assert seen == []


def test_the_model_sees_only_the_signed_in_patients_records_and_no_identity():
    http, seen = client()
    answer = http.post("/portal/soma/ask", json={"question": "Where is my test?"}, headers={"Cookie": ALICE})
    assert answer.json() == {"answer": "An answer."}
    assert answer.headers["cache-control"] == "no-store"
    system, question = seen[0]
    assert question == "Where is my test?"
    assert "alice panel (ref AAAAAAAA)" in system
    for absent in ("bob", "Surname", "1990", "alice-id", ORDER["alice"], "secret-tail"):
        assert absent not in system
    assert "NOW: the sample did not pass the quality check" in system
    assert "belong to the person asking, and to nobody else" in system
    assert "replaced by a newer version" in system
    assert "current (an amended version)" in system
    assert "WITHDRAWN, no longer valid" in system
    http.post("/portal/soma/ask", json={"question": "And mine?"}, headers={"Cookie": BOB})
    assert "bob panel" in seen[1][0] and "alice" not in seen[1][0]  # nothing is remembered between callers


def test_a_patient_id_or_history_cannot_be_supplied():
    http, seen = client()
    for extra in ({"patient_id": "bob-id"}, {"history": []}):
        refused = http.post("/portal/soma/ask", json={"question": "hello", **extra}, headers={"Cookie": ALICE})
        assert refused.status_code == 422 and refused.json() == {"detail": "invalid_request"}
    assert http.post("/portal/soma/ask", json={"question": "x" * 501}, headers={"Cookie": ALICE}).status_code == 422
    assert seen == []


def test_another_origin_is_refused():
    http, seen = client()
    refused = http.post("/portal/soma/ask", json={"question": "hello"}, headers={"Cookie": ALICE, "Origin": "https://elsewhere.example"})
    assert refused.status_code == 403 and seen == []


def test_a_failing_or_silent_model_is_reported_without_details():
    def broken(_system, _question):
        raise OSError("secret path")

    for model in (broken, lambda _s, _q: ""):
        http, _ = client(model)
        for _ in range(2):  # the lock is released after a failure
            failed = http.post("/portal/soma/ask", json={"question": "hello"}, headers={"Cookie": ALICE})
            assert failed.status_code == 503 and failed.json() == {"detail": "model_unavailable"}
