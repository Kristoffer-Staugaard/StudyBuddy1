// Claude's work: jobs Claude does in the background (Claude Code on your plan), and for each run
// what it did, step by step: the activity log. Start a job, watch it live, stop it.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";

import { api, type ClaudeJob, type JobStep, type JobsWaiting } from "../api";
import { ModelSelects } from "../ask/ModelPicker";
import { doing } from "../ask/toolLabels";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { useToast } from "../components/Toast";
import { NotesView } from "../workspace/NotesView";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What's waiting, in words: "2 new files · 1 sheet to split". */
function waitingParts(w: JobsWaiting, parts: ("import" | "split" | "notes" | "check" | "videos")[]): string | null {
  const words = parts.flatMap((p) => {
    if (p === "import" && w.import_inbox) return [plural(w.import_inbox, "new file") + " in your Inbox"];
    if (p === "split" && w.split_sheets) return [plural(w.split_sheets, "sheet") + " to split"];
    if (p === "notes") return [w.lectures && plural(w.lectures, "lecture") + " without notes", w.fixes && plural(w.fixes, "note") + " to fix"].filter((x): x is string => !!x);
    if (p === "check" && w.check) return [plural(w.check, "note") + " to check"];
    if (p === "videos")
      return [w.exercise_videos && plural(w.exercise_videos, "exercise") + " without videos", w.video_check && plural(w.video_check, "exercise") + " with video moments to check"].filter(
        (x): x is string => !!x,
      );
    return [];
  });
  return words.length ? words.join(" · ") : null;
}

const PROCESS = {
  kind: "process" as const,
  title: "Process new material",
  what: "Everything in one go: import new files, split new sheets, write notes for new lectures, then a separate Claude checks those notes against the pages they cite. Notes that pass still wait for your approval. Last, new exercises get their video moments, checked the same way.",
  waiting: (w: JobsWaiting) => waitingParts(w, ["import", "split", "notes", "check", "videos"]),
};

const AVAILABLE: { kind: ClaudeJob["kind"]; title: string; what: string; waiting: (w: JobsWaiting) => string | null }[] = [
  {
    kind: "import_inbox",
    title: "Import new files",
    what: "Claude reads the new PDFs in your Inbox, decides course, week and kind the way your other material is placed, adds them, and splits new sheets. Files it isn't sure about stay in the Inbox for you.",
    waiting: (w) => waitingParts(w, ["import"]),
  },
  {
    kind: "split_sheets",
    title: "Split new sheets",
    what: "Claude reads each exercise sheet that has no exercises yet and splits it, labelled the way your course's other sheets are, and links the textbook.",
    waiting: (w) => waitingParts(w, ["split"]),
  },
  {
    kind: "notes",
    title: "Notes for new lectures",
    what: "Claude writes notes and cheat-sheet rows for lectures without notes (and fixes notes that failed their check), then a separate Claude checks them. You approve them on the Notes page.",
    waiting: (w) => waitingParts(w, ["notes", "check"]),
  },
  {
    kind: "exercise_videos",
    title: "Videos for exercises",
    what: "Claude reads each exercise and the transcripts of its videos, and picks the moments that help: a worked example like it, and the ideas it needs. Then a separate Claude checks every moment. They show in the exercise's Help tab under Videos.",
    waiting: (w) => waitingParts(w, ["videos"]),
  },
];

export function ClaudeWorkPage() {
  const { slug } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => api.jobs(),
    // Live while Claude works; now and then while a job waits for the session limit to reset.
    refetchInterval: (q) =>
      q.state.data?.some((j) => j.status === "running") ? 1500 : q.state.data?.some((j) => j.status === "paused") ? 30_000 : false,
  });
  const waiting = useQuery({ queryKey: ["jobs-waiting"], queryFn: api.jobsWaiting });
  const running = jobs.data?.find((j) => j.status === "running");

  // When a run finishes, what it changed shows up everywhere.
  const wasRunning = useRef<number | null>(null);
  useEffect(() => {
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries();
    }
    wasRunning.current = running?.id ?? null;
  }, [running, queryClient]);

  if (jobs.isPending || waiting.isPending) return <Loading />;
  const error = jobs.error ?? waiting.error;
  if (error) return <ErrorState error={error} />;

  const start = async (kind: ClaudeJob["kind"]) => {
    try {
      await api.startJob(kind);
      await queryClient.invalidateQueries({ queryKey: ["jobs"] });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Claude's work" }]} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-[1_1_360px]">
          <h1 className="text-[28px] font-semibold tracking-tight">Claude's work</h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            Jobs Claude does for you in the background while you study, and everything it did, step by step. It uses your Claude plan,
            like the chat.
          </p>
        </div>
        <ModelSelects which="jobs" title="Claude for these jobs" />
      </header>

      <ProcessCard waiting={PROCESS.waiting(waiting.data!)} busy={!!running} onStart={() => void start("process")} />

      <section className="grid gap-3 md:grid-cols-2">
        {AVAILABLE.map((a) => {
          const note = a.waiting(waiting.data!);
          return (
            <article key={a.kind} className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-medium">{a.title}</h2>
                  <p className="mt-0.5 text-sm text-zinc-400">{a.what}</p>
                </div>
                <button
                  onClick={() => void start(a.kind)}
                  disabled={!!running || !note}
                  className="shrink-0 rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 enabled:hover:bg-white disabled:opacity-30"
                >
                  Start
                </button>
              </div>
              <p className={`text-xs ${note ? "text-amber-300" : "text-zinc-500"}`}>{note ?? "Nothing waiting"}</p>
            </article>
          );
        })}
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">Runs</h2>
        {jobs.data!.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 bg-[#10151c] px-5 py-[18px] text-sm text-zinc-400">
            Nothing yet. Start a job above and its steps show up here as Claude works.
          </p>
        ) : (
          jobs.data!.map((j, i) => <Run key={j.id} job={j} slug={slug!} startOpen={i === 0} busy={!!running} />)
        )}
      </section>
    </div>
  );
}

const STATUS: Record<string, { text: string; tone: string }> = {
  running: { text: "Working…", tone: "bg-sky-950 text-sky-300" },
  paused: { text: "Paused", tone: "bg-amber-950 text-amber-300" },
  done: { text: "Done", tone: "bg-emerald-950 text-emerald-300" },
  failed: { text: "Failed", tone: "bg-rose-950 text-rose-300" },
  stopped: { text: "Stopped", tone: "bg-zinc-800 text-zinc-400" },
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function duration(job: ClaudeJob): string {
  // A paused job's clock stops at the pause (its last step), not at "now".
  const pausedAt = job.status === "paused" ? job.steps.at(-1)?.at : undefined;
  const end = job.finished_at ? new Date(job.finished_at) : pausedAt ? new Date(pausedAt) : new Date();
  const s = Math.max(0, Math.round((end.getTime() - new Date(job.started_at).getTime()) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function ProcessCard({ waiting, busy, onStart }: { waiting: string | null; busy: boolean; onStart: () => void }) {
  return (
    <article className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-sky-900/70 bg-gradient-to-br from-[#13213a] to-zinc-900 px-5 py-4">
      <div className="min-w-0 flex-[1_1_320px]">
        <h2 className="text-lg font-semibold">{PROCESS.title}</h2>
        <p className="mt-0.5 text-sm text-zinc-300">{PROCESS.what}</p>
        <p className={`mt-2 text-xs ${waiting ? "text-amber-300" : "text-zinc-500"}`}>{waiting ?? "Nothing waiting right now"}</p>
      </div>
      <button
        onClick={onStart}
        disabled={busy || !waiting}
        className="rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium text-zinc-950 enabled:hover:bg-white disabled:opacity-30"
      >
        {busy ? "Claude is working…" : "Process new material"}
      </button>
    </article>
  );
}

const clockTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "05:12", or "Thu 05:12" when it isn't today. */
function resumeLabel(iso: string): string {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? clockTime(iso) : `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${clockTime(iso)}`;
}

function Run({ job, slug, startOpen, busy }: { job: ClaudeJob; slug: string; startOpen: boolean; busy: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const queryClient = useQueryClient();
  const tools = job.steps.filter((s) => s.kind === "tool");
  const stage = job.steps.filter((s) => s.kind === "stage").at(-1)?.name;
  const status = STATUS[job.status] ?? STATUS.stopped;
  const toast = useToast();
  const act = async (call: () => Promise<unknown>) => {
    try {
      await call();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    void queryClient.invalidateQueries({ queryKey: ["jobs"] });
  };
  return (
    <article className="rounded-xl border border-zinc-800 bg-zinc-900">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="press-card flex w-full items-center gap-3 px-[18px] py-3 text-left">
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${status.tone} ${job.status === "running" ? "animate-pulse" : ""}`}>{status.text}</span>
        <span className="font-medium">{job.title}</span>
        <span className="text-[13px] text-zinc-500">
          {when(job.started_at)} · {duration(job)} · {tools.length} step{tools.length === 1 ? "" : "s"}
        </span>
        <span className="ml-auto text-zinc-500">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-zinc-800 px-[18px] py-3.5">
          {job.status === "running" && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 text-zinc-300">
                <span className="size-1.5 animate-pulse rounded-full bg-sky-400" />
                {stage && <span className="text-zinc-500">{stage}:</span>}
                {job.steps.at(-1)?.kind === "stage" ? "Starting…" : tools.length ? `${doing(tools.at(-1)!.name)}…` : "Starting…"}
              </span>
              <button
                onClick={async () => {
                  await api.stopJob(job.id);
                  void queryClient.invalidateQueries({ queryKey: ["jobs"] });
                }}
                className="rounded-lg border border-zinc-600 px-3 py-1 text-sm hover:border-zinc-400"
              >
                Stop
              </button>
            </div>
          )}
          {job.status === "paused" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-900/70 bg-amber-950/30 px-3.5 py-2.5 text-sm text-amber-100">
              <span>
                Paused at your Claude plan's session limit
                {job.paused_stage_label && <span className="text-amber-300/80"> during “{job.paused_stage_label}”</span>}.{" "}
                {job.resume_at && <>Continues by itself at {resumeLabel(job.resume_at)}.</>}
              </span>
              <span className="flex gap-1.5">
                <button
                  onClick={() => void act(() => api.continueJob(job.id))}
                  disabled={busy}
                  title={busy ? "Claude is working on something else" : "If the limit has reset already"}
                  className="rounded-lg bg-amber-200 px-3 py-1 text-sm font-medium text-zinc-950 enabled:hover:bg-amber-100 disabled:opacity-40"
                >
                  Continue now
                </button>
                <button onClick={() => void act(() => api.stopJob(job.id))} className="rounded-lg border border-amber-800 px-3 py-1 text-sm text-amber-200 hover:border-amber-600">
                  Stop
                </button>
              </span>
            </div>
          )}
          {job.summary && (
            <div className="rounded-lg bg-[#10151c] px-3.5 py-2.5">
              <p className="mb-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-500 uppercase">Claude's report</p>
              <NotesView markdown={job.summary} />
            </div>
          )}
          {job.error && job.status !== "paused" && <p className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-[13px] whitespace-pre-wrap text-rose-300">{job.error}</p>}
          {job.steps.length > 0 && (
            <ol className="flex flex-col gap-1.5 text-[13px]">
              {job.steps.map((s, i) => (
                <Step key={i} step={s} slug={slug} />
              ))}
            </ol>
          )}
        </div>
      )}
    </article>
  );
}

/** Links to what a tool call is about: the sheet, topic or PDF in its input. */
function links(detail: string, slug: string): { to: string; label: string }[] {
  try {
    const input = JSON.parse(detail) as Record<string, unknown>;
    const out: { to: string; label: string }[] = [];
    if (typeof input.sheet_id === "number") out.push({ to: `/s/${slug}/w/${input.sheet_id}`, label: "Open the sheet" });
    if (typeof input.topic_id === "number") out.push({ to: `/s/${slug}/notes/${input.topic_id}`, label: "Open the topic" });
    if (typeof input.material_id === "number") out.push({ to: `/s/${slug}/m/${input.material_id}`, label: "Open the PDF" });
    return out;
  } catch {
    return [];
  }
}

function Step({ step: s, slug }: { step: JobStep; slug: string }) {
  if (s.kind === "stage")
    return <li className="mt-2 border-t border-zinc-800 pt-2.5 text-xs font-semibold tracking-[0.06em] text-zinc-400 uppercase first:mt-0 first:border-0 first:pt-0">{s.name}</li>;
  if (s.kind === "text") return <li className="text-zinc-300">{s.detail}</li>;
  if (s.kind === "result") return <li className="ml-5 border-l border-zinc-800 pl-3 text-zinc-500">→ {s.detail}</li>;
  return (
    <li className="flex flex-wrap items-baseline gap-x-2">
      <span className="font-medium text-zinc-200">{doing(s.name)}</span>
      <code className="min-w-0 truncate font-mono text-[11px] text-zinc-500">{s.detail}</code>
      {links(s.detail, slug).map((l) => (
        <Link key={l.to} to={l.to} className="text-xs text-sky-400 hover:underline">
          {l.label}
        </Link>
      ))}
    </li>
  );
}
