import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

// In development, Vite forwards /api to the Python server on port 8000.
const API_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "" : "https://vibecoach-ai-mentor-api.onrender.com")
).replace(/\/$/, "");

export const InterviewTypeSchema = z.enum(["mixed", "behavioral", "technical", "practical"]);
export type InterviewType = z.infer<typeof InterviewTypeSchema>;
export const DifficultySchema = z.enum(["beginner", "intermediate", "senior", "expert"]);
export type Difficulty = z.infer<typeof DifficultySchema>;

export const INTERVIEW_TYPES: { value: InterviewType; label: string; description: string }[] = [
  { value: "mixed", label: "Mixed", description: "One technical, one behavioral, one culture-fit question." },
  { value: "behavioral", label: "Behavioral", description: "Situational and past-experience questions only." },
  { value: "technical", label: "Technical", description: "Role-specific technical questions — coding, systems, and problem-solving." },
  { value: "practical", label: "Practical assessment", description: "Hands-on, task-based exercises like a live coding round or take-home challenge." },
];

export const DIFFICULTIES: { value: Difficulty; label: string; description: string }[] = [
  { value: "beginner", label: "Beginner", description: "Build confidence with fundamentals." },
  { value: "intermediate", label: "Intermediate", description: "Realistic questions for most roles." },
  { value: "senior", label: "Senior", description: "Ownership, tradeoffs, and depth." },
  { value: "expert", label: "Expert", description: "Ambiguous, high-impact scenarios." },
];

const InputSchema = z.object({
  jobTitle: z.string().min(1),
  jobDescription: z.string().min(1),
  interviewType: InterviewTypeSchema.default("mixed"),
  questionCount: z.number().int().min(3).max(10).default(3),
  difficulty: DifficultySchema.default("intermediate"),
});

const QuestionsSchema = z.object({
  questions: z.array(z.string()).min(3).max(10),
});

const AnswerScoreSchema = z.object({
  score: z.number().int().min(0).max(100),
  clarity: z.number().min(0).max(10),
  fillerCount: z.number().int().min(0),
  feedback: z.array(z.object({
    type: z.enum(["good", "warn"]),
    title: z.string(),
    detail: z.string(),
  })).min(1),
});

async function callApi(path: string, body: unknown): Promise<unknown> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in to run a practice interview.");
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.session.access_token}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`The interview service returned ${response.status}.`);
  return response.json();
}

export async function generateInterviewQuestions({ data }: { data: z.input<typeof InputSchema> }) {
  const input = InputSchema.parse(data);
  return QuestionsSchema.parse(
    await callApi("/api/generate-questions", {
      job_title: input.jobTitle,
      job_description: input.jobDescription,
      interview_type: input.interviewType,
      question_count: input.questionCount,
      difficulty: input.difficulty,
    }),
  );
}

const AnswerSchema = z.object({
  jobTitle: z.string().min(1),
  jobDescription: z.string().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
  interviewType: InterviewTypeSchema.default("mixed"),
  difficulty: DifficultySchema.default("intermediate"),
});

export async function scoreInterviewAnswer({ data }: { data: z.input<typeof AnswerSchema> }) {
  const input = AnswerSchema.parse(data);
  return AnswerScoreSchema.parse(
    await callApi("/api/score-answer", {
      job_title: input.jobTitle,
      job_description: input.jobDescription,
      question: input.question,
      answer: input.answer,
      interview_type: input.interviewType,
      difficulty: input.difficulty,
    }),
  );
}
