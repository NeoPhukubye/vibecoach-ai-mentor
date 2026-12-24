import json
import os
from functools import lru_cache
from typing import Literal

import httpx
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

MODEL = "gemini-2.5-flash"

InterviewType = Literal["mixed", "behavioral", "technical", "practical"]
Difficulty = Literal["beginner", "intermediate", "senior", "expert"]

app = FastAPI(title="AI Interview Simulator API")

# Allow the frontend (which may be hosted on a different domain, e.g. Lovable)
# to call this API from the browser, but never with cookies or logins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

bearer = HTTPBearer()


@lru_cache
def get_client() -> genai.Client:
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise HTTPException(status_code=503, detail="GEMINI_API_KEY is not configured")
    return genai.Client(api_key=key)


def require_user(credentials: HTTPAuthorizationCredentials = Depends(bearer)) -> None:
    """Only signed-in users may spend the Gemini quota. Supabase checks the token."""
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_PUBLISHABLE_KEY")
    if not url or not key:
        raise HTTPException(status_code=503, detail="Supabase is not configured")
    try:
        response = httpx.get(
            f"{url.rstrip('/')}/auth/v1/user",
            headers={"apikey": key, "Authorization": f"Bearer {credentials.credentials}"},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Sign-in could not be checked") from exc
    if response.status_code >= 500:
        raise HTTPException(status_code=503, detail="Sign-in could not be checked")
    if response.status_code != 200:
        raise HTTPException(status_code=401, detail="Sign in again")


QUESTION_STYLES: dict[str, str] = {
    "mixed": (
        "Mix technical/role-specific, situational/behavioral and "
        "cultural-fit/motivation questions."
    ),
    "behavioral": (
        "Ask only behavioral questions. Each should ask for a real past situation "
        "(situation, task, action, result) that shows how the candidate would handle "
        "the core responsibilities of this role."
    ),
    "technical": (
        "Ask only technical questions about the tools, languages, systems or domain "
        "knowledge in the description. Include at least one problem-solving or debugging "
        "scenario and, if relevant, a coding or system-design question."
    ),
    "practical": (
        "Write only practical, hands-on tasks like a live exercise or take-home "
        "assignment. Each must be a short, self-contained brief with enough context "
        "to attempt it."
    ),
}


class JobInput(BaseModel):
    job_title: str = Field(min_length=1, max_length=300)
    job_description: str = Field(min_length=1, max_length=20_000)
    interview_type: InterviewType = "mixed"
    question_count: int = Field(default=3, ge=3, le=10)
    difficulty: Difficulty = "intermediate"


class AnswerInput(BaseModel):
    job_title: str = Field(min_length=1, max_length=300)
    job_description: str = Field(min_length=1, max_length=20_000)
    question: str = Field(min_length=1, max_length=5_000)
    answer: str = Field(min_length=1, max_length=20_000)
    interview_type: InterviewType = "mixed"
    difficulty: Difficulty = "intermediate"


@app.get("/")
def health_check():
    return {"status": "ok"}


@app.post("/api/generate-questions", dependencies=[Depends(require_user)])
def generate_questions(job_input: JobInput):
    client = get_client()
    system_instruction = (
        "You are an elite recruiter. "
        f"{QUESTION_STYLES[job_input.interview_type]} "
        f"Generate exactly {job_input.question_count} items. Match ambiguity, depth and "
        "expected seniority to the difficulty. Refer to concrete responsibilities or "
        "requirements from the description, so the questions could not be reused for a "
        'different role. Return only valid JSON: {"questions": ["..."]}.'
    )
    user_message = (
        f"Job title: {job_input.job_title}\n"
        f"Interview type: {job_input.interview_type}\n"
        f"Difficulty: {job_input.difficulty}\n"
        f"Job description: {job_input.job_description}"
    )
    try:
        response = client.models.generate_content(
            model=MODEL,
            contents=user_message,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
            ),
        )
        questions = [str(q) for q in json.loads(response.text)["questions"]]
        if len(questions) < job_input.question_count:
            raise ValueError("Gemini returned too few questions")
        return {"questions": questions[: job_input.question_count]}
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Failed to generate interview questions") from exc


@app.post("/api/score-answer", dependencies=[Depends(require_user)])
def score_answer(answer_input: AnswerInput):
    client = get_client()
    system_instruction = (
        "You are a strict but constructive interview coach. Score the candidate's answer "
        "against the job and question. Return only valid JSON with this exact shape: "
        '{"score": 0, "clarity": 0, "fillerCount": 0, "feedback": '
        '[{"type":"good","title":"...","detail":"..."}]}. '
        "Score 0-100, clarity 0-10, detect filler words such as um, uh, like, you know. "
        "Give 2-4 specific strengths or improvements. For a practical assessment, judge "
        "the proposed approach, correctness, tradeoffs, and completeness. Do not invent "
        "details that are not in the answer."
    )
    prompt = (
        f"Job: {answer_input.job_title}\n"
        f"Interview type: {answer_input.interview_type}\n"
        f"Difficulty: {answer_input.difficulty}\n"
        f"Job description: {answer_input.job_description}\n\n"
        f"Question/task: {answer_input.question}\n\n"
        f"Candidate answer/submission: {answer_input.answer}"
    )
    try:
        response = client.models.generate_content(
            model=MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
            ),
        )
        return json.loads(response.text)
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Failed to score answer") from exc
