import json
import os

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from pydantic import BaseModel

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

client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

SYSTEM_PROMPT = (
    "You are an elite recruiter. Generate exactly 3 highly targeted interview "
    "questions (one technical, one situational, one cultural fit) based on the "
    "provided job title and description. Respond strictly in valid JSON format "
    'matching this structure: {"questions": ["Q1", "Q2", "Q3"]}. Do not include '
    "any markdown formatting, thoughts, code blocks, or conversational intro/outro text."
)


class JobInput(BaseModel):
    job_title: str
    job_description: str
    interview_type: str = "mixed"
    question_count: int = 3
    difficulty: str = "intermediate"


class AnswerInput(BaseModel):
    job_title: str
    job_description: str
    question: str
    answer: str
    interview_type: str = "mixed"
    difficulty: str = "intermediate"


@app.get("/")
def health_check():
    return {"status": "ok"}


@app.post("/api/generate-questions")
def generate_questions(job_input: JobInput):
    user_message = (
        f"Job title: {job_input.job_title}\n"
        f"Interview type: {job_input.interview_type}\n"
        f"Difficulty: {job_input.difficulty}\n"
        f"Job description: {job_input.job_description}"
    )

    try:
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=user_message,
            config=types.GenerateContentConfig(
                system_instruction=SYSTEM_PROMPT,
                response_mime_type="application/json",
            ),
        )

        raw_text = response.text
        questions = json.loads(raw_text)
        return questions
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to generate interview questions: {exc}",
        ) from exc


@app.post("/api/score-answer")
def score_answer(answer_input: AnswerInput):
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
            model="gemini-2.5-flash",
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                response_mime_type="application/json",
            ),
        )
        return json.loads(response.text)
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Failed to score answer") from exc
