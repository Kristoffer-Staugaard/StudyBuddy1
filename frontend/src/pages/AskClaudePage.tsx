// Ask Claude: everything the StudyBuddy connector in Claude Desktop can do, by what you want to get
// done. Read from the connector itself, so new prompts and tools show up here on their own.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";

import { api, type AskGroup, type AskGuide, type AskPrompt, type Course } from "../api";
import { useAsk } from "../ask/AskClaudeMenu";
import { useClaude } from "../ask/ClaudeProvider";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { inputClass } from "../components/Fields";
import { ErrorState, Loading } from "../components/States";

const GROUPS: { id: AskGroup; title: string; blurb: string }[] = [
  { id: "unstuck", title: "Get unstuck", blurb: "Hints and guiding questions, not the answer, unless you ask for it." },
  { id: "check", title: "Check myself", blurb: "A strict examiner: it solves it first, then points out the first real mistake." },
  { id: "practice", title: "Practice", blurb: "Videos to watch first, then problems with hints, steps and the answer hidden until you reveal them." },
  { id: "notes", title: "Notes", blurb: "Notes and cheat-sheet rows from the course material, with the pages they come from." },
  { id: "more", title: "More", blurb: "" },
];

export function AskClaudePage() {
  const { slug } = useParams();
  const guide = useQuery({ queryKey: ["ask-guide"], queryFn: api.askGuide, staleTime: Infinity });
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });

  if (guide.isPending || sem.isPending) return <Loading />;
  const error = guide.error ?? sem.error;
  if (error) return <ErrorState error={error} />;
  const { prompts, examples, tools } = guide.data!;

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Ask Claude" }]} />
      <header>
        <h1 className="text-[28px] font-semibold tracking-tight">Ask Claude</h1>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">
          What Claude can do with StudyBuddy. Send one to the Claude panel here, or copy it for Claude Desktop (where it's also
          in a chat's <b className="text-zinc-300">+</b> menu → StudyBuddy).
        </p>
      </header>

      {GROUPS.map((g) => {
        const inGroup = prompts.filter((p) => p.group === g.id);
        if (inGroup.length === 0) return null;
        return (
          <section key={g.id} className="flex flex-col gap-2.5">
            <div>
              <h2 className={SECTION}>{g.title}</h2>
              {g.blurb && <p className="mt-0.5 text-[13px] text-zinc-500">{g.blurb}</p>}
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {inGroup.map((p) => (
                <PromptCard key={p.name} prompt={p} courses={sem.data!.courses} />
              ))}
            </div>
          </section>
        );
      })}

      <section className="flex flex-col gap-2.5">
        <div>
          <h2 className={SECTION}>Just ask</h2>
          <p className="mt-0.5 text-[13px] text-zinc-500">No prompt needed: type things like these. Click one to ask it.</p>
        </div>
        <ul className="flex flex-wrap gap-2">
          {examples.map((e) => (
            <ExampleChip key={e} text={e} />
          ))}
        </ul>
      </section>

      <p className="rounded-xl border border-zinc-800 bg-[#10151c] px-5 py-3.5 text-[13px] text-zinc-400">
        Graded work keeps its rule everywhere: <b className="text-amber-300">hints only</b> means hints and concepts,
        never a solution; <b className="text-rose-300">no AI</b> means Claude won't help with it at all.
        After a StudyBuddy update, restart Claude Desktop to get new prompts and tools there (the panel has them at once).
      </p>

      <ToolList tools={tools} />
    </div>
  );
}

const SECTION = "text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase";
const PRIMARY = "rounded-lg bg-zinc-100 px-2.5 py-1 text-[13px] font-medium text-zinc-950 hover:bg-white";
const SECONDARY = "shrink-0 rounded-lg border border-zinc-700 px-2.5 py-1 text-[13px] text-zinc-300 hover:border-zinc-500 hover:text-white";
const BADGE = "rounded-full px-2 py-0.5 text-[11px]";

function PromptCard({ prompt: p, courses }: { prompt: AskPrompt; courses: Course[] }) {
  const ask = useAsk();
  const [open, setOpen] = useState(false);
  const [args, setArgs] = useState<Record<string, string>>({});
  const reads = p.changes.startsWith("Only reads");
  const missing = p.arguments.filter((a) => a.required && !args[a.name]?.trim()).map((a) => label(a.name).toLowerCase());
  const item = { label: p.title, prompt: p.name, args, newChat: p.new_chat };

  return (
    <article className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-medium">{p.title}</h3>
          <p className="mt-0.5 text-sm text-zinc-400">{p.description}</p>
        </div>
        {p.arguments.length === 0 ? (
          <span className="flex shrink-0 gap-1">
            <button onClick={() => void ask.copy(item)} className={SECONDARY}>
              Copy
            </button>
            <button onClick={() => void ask.send(item)} className={PRIMARY}>
              Ask Claude
            </button>
          </span>
        ) : (
          <button onClick={() => setOpen(!open)} aria-expanded={open} className={SECONDARY}>
            {open ? "Close" : "Fill in"}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {p.changes && (
          <span className={`${BADGE} ${reads ? "bg-zinc-800 text-zinc-400" : "bg-sky-950 text-sky-300"}`}>{p.changes}</span>
        )}
        {p.new_chat && <span className={`${BADGE} bg-violet-950 text-violet-300`}>Use a new chat</span>}
      </div>
      {open && (
        <form
          className="flex flex-col gap-2 border-t border-zinc-800 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask.send(item);
          }}
        >
          {p.arguments.map((a) => (
            <label key={a.name} className="flex flex-col gap-1 text-[13px] text-zinc-400">
              <span>
                {label(a.name)}
                {!a.required && <span className="text-zinc-600"> (optional)</span>}
              </span>
              {a.name === "course" ? (
                <select className={inputClass} value={args.course ?? ""} onChange={(e) => setArgs({ ...args, course: e.target.value })}>
                  <option value="">{a.required ? "Choose course…" : "All courses"}</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.code}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className={inputClass}
                  value={args[a.name] ?? ""}
                  placeholder={a.example ? `e.g. ${a.example}` : undefined}
                  onChange={(e) => setArgs({ ...args, [a.name]: e.target.value })}
                />
              )}
            </label>
          ))}
          {missing.length > 0 && <p className="text-[13px] text-zinc-500">Fill in: {missing.join(", ")}</p>}
          <span className="flex gap-1.5">
            <button type="submit" disabled={missing.length > 0} className={`${PRIMARY} disabled:opacity-30`}>
              Ask Claude
            </button>
            <button type="button" disabled={missing.length > 0} onClick={() => void ask.copy(item)} className={`${SECONDARY} disabled:opacity-30`}>
              Copy for Claude Desktop
            </button>
          </span>
        </form>
      )}
    </article>
  );
}

const label = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replace(/_/g, " ");

function ExampleChip({ text }: { text: string }) {
  const claude = useClaude();
  const trimmed = text.replace(/:?\s*…$/, ""); // "Run this Python …: …" needs your own text after it
  return (
    <li>
      <button
        onClick={() => (text.endsWith("…") ? claude.setOpen(true) : claude.send(text))}
        disabled={claude.busy}
        title={text.endsWith("…") ? `Open Claude and write “${trimmed}…”` : "Ask Claude"}
        className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-left text-[13px] text-zinc-300 hover:border-zinc-600"
      >
        “{text}”
      </button>
    </li>
  );
}

const EFFECT = {
  reads: { text: "reads", tone: "text-zinc-500" },
  adds: { text: "adds", tone: "text-sky-400" },
  changes: { text: "changes", tone: "text-amber-400" },
};

/** Every tool Claude can use, for the curious. Claude picks these itself. */
function ToolList({ tools }: { tools: AskGuide["tools"] }) {
  return (
    <details className="rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-3.5">
      <summary className="cursor-pointer text-sm text-zinc-300">
        All {tools.length} tools Claude can use <span className="text-zinc-500">(it picks them itself)</span>
      </summary>
      <ul className="mt-3 flex flex-col gap-1.5">
        {tools.map((t) => (
          <li key={t.name} className="grid grid-cols-[4rem_1fr] gap-x-3 text-[13px] sm:grid-cols-[4rem_12rem_1fr]">
            <span className={EFFECT[t.effect].tone}>{EFFECT[t.effect].text}</span>
            <code className="truncate font-mono text-zinc-300">{t.name}</code>
            <span className="col-start-2 text-zinc-400 sm:col-start-auto">{t.summary}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
