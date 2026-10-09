// A tutor-made practice problem's help, under the problem: hints, the solution step by step and
// the answer, each revealed only when you ask (the server keeps the rest hidden). Also where the
// problem comes from in the course and whether a second tutor chat has checked it.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type ProblemHelp, type Rung } from "../api";
import { AnswerBoxes } from "./AnswerBoxes";
import { NotesView } from "./NotesView";
import { shortTitle, useVideoPlayer } from "./VideoPlayer";

/** What each step on the ladder asks of you, in plain words. */
const RUNG_TASK: Record<Rung, string> = {
  video: "Like an example in the video, with other numbers or sentences.",
  own: "Like the sheet exercises it gets you ready for.",
  understand: "Read the idea, then answer the question at the end.",
  example: "A worked example: say why each step is allowed.",
  gaps: "Fill in the missing steps.",
  exam: "An exam-style question.",
};

export const RUNG_LABEL: Record<Rung, string> = {
  video: "Like the video",
  own: "Like the sheet",
  understand: "Understand",
  example: "Worked example",
  gaps: "Fill the gaps",
  exam: "Exam style",
};

export function RungLine({ rung }: { rung: Rung }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] text-zinc-400">
      <span className="rounded-full bg-blue-950 px-2 py-px text-[11px] font-semibold uppercase tracking-wide text-blue-200">{RUNG_LABEL[rung]}</span>
      {RUNG_TASK[rung]}
    </p>
  );
}

export function PracticeHelp({ exerciseId, slug }: { exerciseId: number; slug: string }) {
  const queryClient = useQueryClient();
  const { data: help } = useQuery({
    queryKey: ["help", exerciseId],
    queryFn: () => api.problemHelp(exerciseId),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!help) return null;

  const reveal = async (what: "hint" | "step" | "answer") => {
    setBusy(true);
    setError(null);
    try {
      queryClient.setQueryData(["help", exerciseId], await api.revealHelp(exerciseId, what));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const failed = help.check_status === "failed";
  const moreHints = help.hints.length < help.hints_total;
  const moreSteps = help.steps.length < help.steps_total;
  const button = "rounded-md border border-zinc-700 px-2.5 py-1 text-[13px] text-zinc-200 hover:border-zinc-500 hover:text-white disabled:opacity-40";

  return (
    <>
      <ProblemGuide help={help} slug={slug} />
      <AnswerBoxes exerciseId={exerciseId} help={help} />
      <section aria-label="Help" className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[15px] font-semibold">Stuck?</h3>
          <CheckLine help={help} />
        </div>

        {failed ? (
          <p className="text-[13px] text-zinc-400">The help is hidden until the tutor fixes it.</p>
        ) : (
          <>
            {help.hints.map((h, i) => (
              <div key={`h${i}`} className="rounded-lg bg-zinc-950/60 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Hint {i + 1}</p>
                <NotesView markdown={h} />
              </div>
            ))}
            {help.steps.length > 0 && (
              <ol className="space-y-2">
                {help.steps.map((s, i) => (
                  <li key={`s${i}`} className="flex gap-2.5 rounded-lg bg-zinc-950/60 px-3 py-2">
                    <span className="mt-0.5 font-mono text-xs text-zinc-500">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <NotesView markdown={s} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {help.answer_md !== null && (
              <div className="rounded-lg border border-emerald-900 bg-emerald-950/40 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-300">Answer</p>
                <NotesView markdown={help.answer_md} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {moreHints && (
                <button disabled={busy} onClick={() => void reveal("hint")} className={button}>
                  {help.hints.length === 0 ? "Show a hint" : "Another hint"} ({help.hints.length + 1} of {help.hints_total})
                </button>
              )}
              {moreSteps && (
                <button disabled={busy} onClick={() => void reveal("step")} className={button}>
                  {help.steps.length === 0 ? "Show the first step" : "Next step"} ({help.steps.length + 1} of {help.steps_total})
                </button>
              )}
              {help.has_answer && help.answer_md === null && (
                <button disabled={busy} onClick={() => void reveal("answer")} className={button}>
                  Show the answer
                </button>
              )}
              {!moreHints && !moreSteps && (help.answer_md !== null || !help.has_answer) && (
                <p className="text-[13px] text-zinc-500">That's all the help there is.</p>
              )}
            </div>
          </>
        )}

        {(help.sources.length > 0 || help.topic_id) && (
          <footer className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-zinc-800 pt-2.5 text-xs text-zinc-400">
            Builds on
            {help.topic_id && (
              <Link
                to={`/s/${slug}/notes/${help.topic_id}`}
                className="rounded-full border border-blue-900 px-2 py-px text-blue-200 hover:border-blue-700 hover:no-underline"
              >
                Notes: {help.topic_title}
              </Link>
            )}
            {help.sources.map((s) => (
              <Link
                key={`${s.material_id}-${s.pages}`}
                to={`/s/${slug}/m/${s.material_id}#page=${s.first_page}`}
                className="rounded-full border border-zinc-700 px-2 py-px text-zinc-300 hover:border-zinc-500 hover:no-underline"
              >
                {s.title} · p. {s.pages}
              </Link>
            ))}
          </footer>
        )}
        {error && <p className="text-[13px] text-rose-300">{error}</p>}
      </section>
    </>
  );
}

/** Right under the problem: what it's asking, the part of the video it follows, and the sheet
 * exercises it gets you ready for. */
function ProblemGuide({ help, slug }: { help: ProblemHelp; slug: string }) {
  const player = useVideoPlayer();
  const [asking, setAsking] = useState(false);
  const chip = "rounded-md border px-2.5 py-1 text-[13px]";
  if (!help.asking_md && !help.video && help.prepares_for.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {help.asking_md && (
          <button
            onClick={() => setAsking(!asking)}
            aria-expanded={asking}
            className={`${chip} ${asking ? "border-blue-700 bg-blue-950/50 text-blue-100" : "border-blue-900 text-blue-200 hover:border-blue-700"}`}
          >
            What is this asking?
          </button>
        )}
        {help.video && player && (
          <button onClick={() => player.play(help.video!, help.video!.at)} className={`${chip} border-zinc-700 text-zinc-200 hover:border-zinc-500`}>
            ▶ Watch this part: {shortTitle(help.video.title)} at {help.video.at_label}
          </button>
        )}
      </div>
      {asking && (
        <div className="rounded-lg border border-blue-950 bg-blue-950/30 px-3 py-2">
          <NotesView markdown={help.asking_md} />
        </div>
      )}
      {help.prepares_for.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-zinc-400">
          Gets you ready for
          {help.prepares_for.map((e) => (
            <Link
              key={e.exercise_id}
              to={`/s/${slug}/w/${e.sheet_id}?e=${e.exercise_id}`}
              title={e.sheet_title}
              className={`rounded-md border px-2 py-px font-mono text-xs hover:no-underline ${e.status === "done" ? "border-emerald-800 text-emerald-300" : "border-zinc-700 text-zinc-200 hover:border-zinc-500"}`}
            >
              {e.label} · {e.sheet_title.replace(/\s*\(.*\)$/, "")}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}

function CheckLine({ help }: { help: ProblemHelp }) {
  if (help.check_status === "checked") return <span className="text-xs text-emerald-300">✓ Checked by a second tutor chat</span>;
  if (help.check_status === "failed")
    return (
      <span className="text-xs text-rose-300" title={help.check_note}>
        Failed a check: {help.check_note}
      </span>
    );
  return <span className="text-xs text-amber-300">Not checked yet: run “Check practice” in a new Claude chat</span>;
}
