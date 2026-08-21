import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Mail, ShieldCheck, Trash2, UserRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { listMyInterviewSessions } from "@/lib/sessions.functions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/settings")({ ssr: false, component: SettingsPage });

function SettingsPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [sessionCount, setSessionCount] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) { navigate({ to: "/auth" }); return; }
      setEmail(data.user.email ?? "");
      setName((data.user.user_metadata?.full_name as string | undefined) ?? "");
      try { const result = await listMyInterviewSessions(); setSessionCount(result.sessions.length); } catch { /* empty state is fine */ }
    });
  }, [navigate]);

  const saveProfile = async () => {
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ data: { full_name: name.trim() } });
    setSaving(false);
    if (error) toast.error(error.message); else toast.success("Profile updated");
  };

  const deleteHistory = async () => {
    if (!window.confirm("Delete all your interview history? This cannot be undone.")) return;
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return;
    const { error } = await supabase.from("interview_sessions").delete().eq("user_id", userData.user.id);
    if (error) toast.error(error.message); else { setSessionCount(0); toast.success("Interview history deleted"); }
  };

  return (
    <div className="min-h-full gradient-hero p-4 sm:p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <p className="text-sm text-accent">Account</p>
          <h1 className="mt-2 text-4xl font-bold">Profile & privacy</h1>
          <p className="mt-2 text-muted-foreground">Control your identity and the practice data stored in your account.</p>
        </div>
        <Card className="border-border/60 bg-card/70 p-6 backdrop-blur">
          <div className="flex items-center gap-3"><UserRound className="h-5 w-5 text-primary" /><div><h2 className="font-semibold">Profile</h2><p className="text-sm text-muted-foreground">This name appears in your dashboard greeting.</p></div></div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm font-medium">Display name<Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" /></label>
            <label className="space-y-2 text-sm font-medium">Email<div className="flex h-10 items-center gap-2 rounded-md border border-border/60 bg-muted/40 px-3 text-sm text-muted-foreground"><Mail className="h-4 w-4" />{email}</div></label>
          </div>
          <Button className="mt-5" onClick={saveProfile} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save profile</Button>
        </Card>
        <Card className="border-border/60 bg-card/70 p-6 backdrop-blur">
          <div className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-accent" /><div><h2 className="font-semibold">Your practice data</h2><p className="text-sm text-muted-foreground">{sessionCount} saved session{sessionCount === 1 ? "" : "s"}. Data is protected by your account.</p></div></div>
          <p className="mt-4 text-sm text-muted-foreground">You can delete your entire interview history at any time. Audio recordings are kept only in your browser during a session and are not uploaded.</p>
          <Button variant="destructive" className="mt-5" onClick={deleteHistory} disabled={!sessionCount}><Trash2 className="mr-2 h-4 w-4" />Delete interview history</Button>
        </Card>
      </div>
    </div>
  );
}