import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Mic, ChevronRight, ChevronLeft, BarChart3, Loader2, Square, Play, Trash2, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  generateInterviewQuestions,
  scoreInterviewAnswer,
  INTERVIEW_TYPES,
  type InterviewType,
  type Difficulty,
} from "@/lib/interview.functions";
import { saveInterviewSession } from "@/lib/sessions.functions";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/interview")({
  ssr: false,
  head: () => ({ meta: [{ title: "Interview Room — VibeCoach" }] }),
  component: InterviewRoom,
});

type JobPayload = {
  jobTitle: string;
  jobDescription: string;
  interviewType?: InterviewType;
  difficulty?: Difficulty;
  questionCount?: number;
};
type Answer = {
  question: string;
  transcript: string;
  score?: number;
  clarity?: number;
  fillerCount?: number;
  feedback?: { type: "good" | "warn"; title: string; detail: string }[];
};

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  }
  interface SpeechRecognition extends EventTarget {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    start(): void;
    stop(): void;
    onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null;
    onerror: (() => void) | null;
  }
  interface SpeechRecognitionResultList {
    readonly length: number;
    [index: number]: { isFinal: boolean; 0: { transcript: string } };
  }
}

function InterviewRoom() {
  const navigate = useNavigate();
  const [current, setCurrent] = useState(0);
  const [questions, setQuestions] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [answerText, setAnswerText] = useState("");
  const [loading, setLoading] = useState(true);
  const [recording, setRecording] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [job, setJob] = useState<JobPayload | null>(null);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    let active = true;
    (async () => {
      const { data: sessionData } = await supabase.auth.getSession();
      const raw = sessionStorage.getItem("vibecoach:job");
      if (!sessionData.session) { toast.error("Sign in to run a practice interview"); navigate({ to: "/auth" }); return; }
      if (!raw) { toast.error("Add a job title and description first"); navigate({ to: "/" }); return; }
      try {
        const parsed = JSON.parse(raw) as JobPayload;
        setJob(parsed);
        startedAtRef.current = Date.now();
        const res = await generateInterviewQuestions({
          data: {
            jobTitle: parsed.jobTitle,
            jobDescription: parsed.jobDescription,
            interviewType: parsed.interviewType ?? "mixed",
            questionCount: parsed.questionCount ?? 3,
            difficulty: parsed.difficulty ?? "intermediate",
          },
        });
        if (active) {
          setQuestions(res.questions);
          setAnswers(res.questions.map((question) => ({ question, transcript: "" })));
        }
      } catch (error) {
        console.error(error);
        toast.error("Could not prepare this interview. Try again.");
        navigate({ to: "/" });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      recognitionRef.current?.stop();
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    };
  }, [navigate]);

  const currentAnswer = answers[current]?.transcript ?? answerText;
  const type = job?.interviewType ?? "mixed";
  const isPractical = type === "practical";

  const beginRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => event.data.size && chunksRef.current.push(event.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const url = URL.createObjectURL(new Blob(chunksRef.current, { type: recorder.mimeType }));
        setRecordingUrl(url);
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);

      const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
      if (Recognition) {
        const recognition = new Recognition();
        recognition.continuous = true;
        recognition.interimResults = false;
        recognition.lang = "en-US";
        recognition.onresult = (event) => {
          let text = "";
          for (let i = 0; i < event.results.length; i++) if (event.results[i].isFinal) text += event.results[i][0].transcript + " ";
          if (text) updateAnswer((answers[current]?.transcript ?? "") + text);
        };
        recognition.onerror = () => toast.info("Audio was saved, but browser transcription is unavailable.");
        recognition.start();
        recognitionRef.current = recognition;
      } else {
        toast.info("Audio recording is active. Type a transcript below when you finish.");
      }
    } catch {
      toast.error("Microphone access is required. Check your browser permissions and try again.");
    }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    recognitionRef.current?.stop();
    setRecording(false);
  };

  const updateAnswer = (value: string) => {
    setAnswerText(value);
    setAnswers((items) => items.map((item, index) => index === current ? { ...item, transcript: value } : item));
  };

  const scoreCurrent = async (): Promise<Answer | null> => {
    const text = answers[current]?.transcript.trim() || answerText.trim();
    if (!text) {
      toast.error(isPractical ? "Submit your approach before continuing." : "Record or type an answer before continuing.");
      return null;
    }
    if (!job) return null;
    setScoring(true);
    try {
      const result = await scoreInterviewAnswer({
        data: {
          jobTitle: job.jobTitle,
          jobDescription: job.jobDescription,
          question: questions[current],
          answer: text,
          interviewType: type,
          difficulty: job.difficulty ?? "intermediate",
        },
      });
      const scoredAnswer = { ...answers[current], question: questions[current], transcript: text, ...result };
      setAnswers((items) => items.map((item, index) => index === current ? scoredAnswer : item));
      return scoredAnswer;
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Could not score this answer.");
      return null;
    } finally {
      setScoring(false);
    }
  };

  const moveNext = async () => {
    if (!(await scoreCurrent())) return;
    setAnswerText(answers[current + 1]?.transcript ?? "");
    setRecordingUrl(null);
    setCurrent((value) => value + 1);
  };

  const finish = async () => {
    if (!job) return;
    const latestAnswer = await scoreCurrent();
    if (!latestAnswer) return;
    setFinishing(true);
    try {
      const finalAnswers = answers.map((item, index) => index === current ? latestAnswer : item);
      const scored = finalAnswers.filter((item) => item.score !== undefined);
      const overallScore = Math.round(scored.reduce((sum, item) => sum + (item.score ?? 0), 0) / Math.max(scored.length, 1));
      const clarityRating = Math.round((scored.reduce((sum, item) => sum + (item.clarity ?? 0), 0) / Math.max(scored.length, 1)) * 10) / 10;
      const fillerCount = scored.reduce((sum, item) => sum + (item.fillerCount ?? 0), 0);
      const feedback = scored.flatMap((item) => item.feedback ?? []).slice(0, 8);
      const { id } = await saveInterviewSession({
        data: {
          jobTitle: job.jobTitle,
          jobDescription: job.jobDescription,
          interviewType: type,
          difficulty: job.difficulty ?? "intermediate",
          questionCount: questions.length,
          questions: finalAnswers.map((item) => JSON.stringify(item)),
          overallScore,
          clarityRating,
          fillerCount,
          fillerBreakdown: { total: fillerCount },
          feedback,
          durationSeconds: Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000)),
        },
      });
      sessionStorage.removeItem("vibecoach:job");
      toast.success("Session saved with AI feedback");
      navigate({ to: "/analytics", search: { session: id } as never });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save session");
      setFinishing(false);
    }
  };

  if (loading) return <div className="grid min-h-full place-items-center p-8"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!questions.length || !job) return null;
  const progress = ((current + 1) / questions.length) * 100;

  return (
    <div className="min-h-full p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">Live Interview</h1>
            <p className="text-sm text-muted-foreground">{job.jobTitle} · {INTERVIEW_TYPES.find((item) => item.value === type)?.label} · {job.difficulty ?? "intermediate"}</p>
          </div>
          <span className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-medium text-accent">MIC + AI READY</span>
        </div>
        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <Card className="border-border/60 bg-card/70 p-6 backdrop-blur">
            <div className="mb-6 flex items-center justify-between text-xs font-medium">
              <span className="text-muted-foreground">Question <b className="text-foreground">{current + 1}</b> of {questions.length}</span>
              <span className="text-accent">{Math.round(progress)}%</span>
            </div>
            <Progress value={progress} className="mb-6 h-2" />
            <div className="rounded-xl border border-border/60 bg-background/60 p-6">
              <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-accent">
                {isPractical && <ClipboardCheck className="h-4 w-4" />} {isPractical ? "Assessment task" : "Question"}
              </p>
              <p className="mt-3 text-lg leading-relaxed sm:text-xl">{questions[current]}</p>
            </div>
            <div className="mt-6 space-y-3">
              <label className="text-sm font-medium">{isPractical ? "Your submission / approach" : "Transcript or written answer"}</label>
              <textarea
                value={currentAnswer}
                onChange={(event) => updateAnswer(event.target.value)}
                placeholder={isPractical ? "Explain your solution, paste code, or describe the steps you would take…" : "Your live transcript will appear here. You can edit it before scoring."}
                className="min-h-32 w-full resize-y rounded-xl border border-border/60 bg-background/60 p-4 text-sm leading-relaxed outline-none ring-primary focus:ring-2"
              />
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <Button onClick={recording ? stopRecording : beginRecording} variant={recording ? "destructive" : "default"} className={!recording ? "gradient-primary" : ""}>
                {recording ? <Square className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
                {recording ? "Stop recording" : "Record answer"}
              </Button>
              {recordingUrl && <Button variant="outline" onClick={() => new Audio(recordingUrl).play()}><Play className="mr-2 h-4 w-4" /> Replay</Button>}
              {recordingUrl && <Button variant="ghost" onClick={() => { URL.revokeObjectURL(recordingUrl); setRecordingUrl(null); }}><Trash2 className="mr-2 h-4 w-4" /> Delete audio</Button>}
            </div>
            {answers[current]?.score !== undefined && <div className="mt-5 rounded-xl border border-accent/30 bg-accent/10 p-4 text-sm"><b>AI score: {answers[current].score}/100</b> · clarity {answers[current].clarity}/10</div>}
          </Card>
          <Card className="flex flex-col border-border/60 bg-card/70 p-6 backdrop-blur">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">Answer coaching</p>
            <h2 className="mt-2 font-display text-xl font-bold">{isPractical ? "Show your working" : "Speak naturally"}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{isPractical ? "Treat this like a real assessment. Explain assumptions, tradeoffs, and how you would verify the result." : "Record your answer, review the transcript, and submit it for specific AI feedback before moving on."}</p>
            {answers[current]?.feedback?.length ? <ul className="mt-6 space-y-3">{answers[current].feedback.map((item, index) => <li key={index} className="rounded-lg bg-background/60 p-3 text-sm"><b>{item.title}</b><p className="mt-1 text-muted-foreground">{item.detail}</p></li>)}</ul> : <p className="mt-6 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Your score and feedback will appear here after submission.</p>}
            <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-6">
              <Button variant="ghost" size="sm" disabled={current === 0} onClick={() => { setCurrent((value) => value - 1); setAnswerText(answers[current - 1]?.transcript ?? ""); }}><ChevronLeft className="mr-1 h-4 w-4" /> Previous</Button>
              {current < questions.length - 1 ? <Button size="sm" disabled={scoring} onClick={moveNext}>{scoring ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Score & next <ChevronRight className="ml-1 h-4 w-4" /></Button> : <Button size="sm" disabled={scoring || finishing} onClick={finish}>{scoring || finishing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <BarChart3 className="mr-2 h-4 w-4" />} Finish & save</Button>}
            </div>
          </Card>
        </div>
        <p className="mt-6 text-center text-xs text-muted-foreground">Need to quit? <Link to="/" className="underline">Return to setup</Link> — this session won't be saved.</p>
      </div>
    </div>
  );
}