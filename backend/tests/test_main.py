import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

import main

JOB = {"job_title": "Engineer", "job_description": "Build APIs"}
ANSWER = {**JOB, "question": "Why?", "answer": "Because."}
SIGNED_IN = {"Authorization": "Bearer good"}

client = TestClient(main.app)


class FakeGemini:
    """Stands in for the Gemini client and records each request."""

    def __init__(self, reply):
        self.reply, self.calls, self.models = reply, [], self

    def generate_content(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(text=json.dumps(self.reply))


@pytest.fixture(autouse=True)
def supabase(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://supabase.test")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "public")

    def get(url, headers, timeout):
        assert url == "https://supabase.test/auth/v1/user"
        return httpx.Response(200 if headers["Authorization"] == "Bearer good" else 401)

    monkeypatch.setattr(main.httpx, "get", get)


@pytest.fixture
def gemini(monkeypatch):
    fake = FakeGemini({"questions": [f"Q{i}" for i in range(12)]})
    monkeypatch.setattr(main, "get_client", lambda: fake)
    return fake


def test_health():
    assert client.get("/").json() == {"status": "ok"}


@pytest.mark.parametrize("path,body", [("generate-questions", JOB), ("score-answer", ANSWER)])
def test_requires_a_valid_sign_in(gemini, path, body):
    assert client.post(f"/api/{path}", json=body).status_code in (401, 403)
    bad = client.post(f"/api/{path}", json=body, headers={"Authorization": "Bearer bad"})
    assert bad.status_code == 401
    assert gemini.calls == []


def test_unreachable_supabase_is_reported(gemini, monkeypatch):
    monkeypatch.setattr(main.httpx, "get", lambda *a, **k: httpx.Response(526))
    assert client.post("/api/generate-questions", json=JOB, headers=SIGNED_IN).status_code == 503
    assert gemini.calls == []


def test_returns_the_requested_number_and_type(gemini):
    body = {**JOB, "question_count": 5, "interview_type": "practical"}
    response = client.post("/api/generate-questions", json=body, headers=SIGNED_IN)
    assert response.json() == {"questions": ["Q0", "Q1", "Q2", "Q3", "Q4"]}
    instruction = gemini.calls[0]["config"].system_instruction
    assert "exactly 5 items" in instruction and "hands-on tasks" in instruction


def test_too_few_questions_is_an_error(gemini):
    gemini.reply = {"questions": ["only one"]}
    assert client.post("/api/generate-questions", json=JOB, headers=SIGNED_IN).status_code == 502


def test_scores_an_answer(gemini):
    gemini.reply = {"score": 80, "clarity": 7, "fillerCount": 1, "feedback": []}
    response = client.post("/api/score-answer", json=ANSWER, headers=SIGNED_IN)
    assert response.status_code == 200 and response.json()["score"] == 80


def test_missing_gemini_key_is_reported(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    main.get_client.cache_clear()
    assert client.post("/api/score-answer", json=ANSWER, headers=SIGNED_IN).status_code == 503
