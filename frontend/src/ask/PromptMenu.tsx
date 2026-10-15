// The Claude panel's Prompts menu: every StudyBuddy prompt (the same ones as Claude Desktop's +
// menu), by what you want to get done. A prompt fills in its fields from the screen you're on and
// is sent at once; when something it needs is missing, you fill that in first.

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useMatch } from "react-router";

import { api, type AskGroup, type AskPrompt } from "../api";
import { inputClass } from "../components/Fields";
import { useAsk } from "./useAsk";
import { useClaude } from "./ClaudeProvider";

const GROUPS: { id: AskGroup; title: string }[] = [
  { id: "unstuck", title: "Get unstuck" },
  { id: "check", title: "Check myself" },
  { id: "practice", title: "Practice" },
  { id: "notes", title: "Notes" },
  { id: "more", title: "More" },
];

const label = (name: string) => (name.charAt(0).toUpperCase() + name.slice(1)).replace(/_/g, " ");

export function PromptMenu() {
  const [open, setOpen] = useState(false);
  const [filling, setFilling] = useState<AskPrompt | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const prompts = useQuery({ queryKey: ["prompts"], queryFn: api.prompts, staleTime: Infinity, enabled: open });
  const { screen, busy } = useClaude();
  const ask = useAsk();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // close the menu, not the panel
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) setFilling(null);
  }, [open]);

  const send = (p: AskPrompt, args: Record<string, string>) => {
    setOpen(false);
    const about = args.exercise ?? args.topic ?? (args.sheet && `sheet ${args.sheet}`) ?? args.course;
    void ask.send({ label: about ? `${p.title}: ${about}` : p.title, prompt: p.name, args, newChat: p.new_chat });
  };
  const pick = (p: AskPrompt) => {
    const args = Object.fromEntries(p.arguments.flatMap((a) => (screen?.args?.[a.name] ? [[a.name, screen.args[a.name]]] : [])));
    if (p.arguments.some((a) => a.required && !args[a.name])) setFilling(p);
    else send(p, args);
  };

  return (
    <div ref={ref} className="relative self-end">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded-lg px-2 py-1.5 text-[13px] text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-30"
      >
        Prompts
      </button>
      {open && (
        <div className="animate-pop-up absolute bottom-full left-0 z-30 mb-2 max-h-[70vh] w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl">
          {filling ? (
            <PromptForm prompt={filling} initial={screen?.args ?? {}} onBack={() => setFilling(null)} onSend={(args) => send(filling, args)} />
          ) : prompts.isPending ? (
            <p className="px-2 py-1.5 text-sm text-zinc-500">Loading…</p>
          ) : prompts.error ? (
            <p className="px-2 py-1.5 text-sm text-rose-400">{prompts.error.message}</p>
          ) : (
            GROUPS.map((g) => {
              const inGroup = prompts.data.filter((p) => p.group === g.id);
              if (inGroup.length === 0) return null;
              return (
                <section key={g.id} className="py-1" role="menu" aria-label={g.title}>
                  <h3 className="px-2 pb-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-500 uppercase">{g.title}</h3>
                  {inGroup.map((p) => (
                    <button key={p.name} role="menuitem" onClick={() => pick(p)} className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-zinc-800">
                      <span className="block text-sm">
                        {p.title}
                        {p.new_chat && <span className="text-zinc-500"> · new chat</span>}
                      </span>
                      <span className="block text-xs text-zinc-500">
                        {p.description}
                        {p.changes && <span className={p.changes.startsWith("Only reads") ? "" : "text-sky-400/80"}> {p.changes}.</span>}
                      </span>
                    </button>
                  ))}
                </section>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/** The fields the screen couldn't fill in. */
function PromptForm({ prompt: p, initial, onBack, onSend }: { prompt: AskPrompt; initial: Record<string, string>; onBack: () => void; onSend: (args: Record<string, string>) => void }) {
  const slug = useMatch("/s/:slug/*")?.params.slug;
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!), enabled: !!slug });
  const [args, setArgs] = useState<Record<string, string>>(() =>
    Object.fromEntries(p.arguments.flatMap((a) => (initial[a.name] ? [[a.name, initial[a.name]]] : []))),
  );
  const missing = p.arguments.some((a) => a.required && !args[a.name]?.trim());
  return (
    <form
      className="flex flex-col gap-2 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) onSend(Object.fromEntries(Object.entries(args).filter(([, v]) => v.trim())));
      }}
    >
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="Back to the prompts" className="rounded px-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white">
          ←
        </button>
        <span className="text-sm font-medium">{p.title}</span>
      </div>
      {p.arguments.map((a, i) => (
        <label key={a.name} className="flex flex-col gap-1 text-[13px] text-zinc-400">
          <span>
            {label(a.name)}
            {!a.required && <span className="text-zinc-600"> (optional)</span>}
          </span>
          {a.name === "course" ? (
            <select className={inputClass} value={args.course ?? ""} onChange={(e) => setArgs({ ...args, course: e.target.value })} autoFocus={i === 0}>
              <option value="">{a.required ? "Choose course…" : "All courses"}</option>
              {sem.data?.courses.map((c) => (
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
              autoFocus={i === 0 || (!!args.course && i === 1)}
            />
          )}
        </label>
      ))}
      <button type="submit" disabled={missing} className="self-start rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-30">
        Send to Claude
      </button>
    </form>
  );
}
