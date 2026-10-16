// Which Claude model, and how much effort: a small chip ("Opus · high ▾") that opens a menu. One
// setting for the chat panel, one for background jobs; kept by the app, so it holds everywhere.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { api, type ClaudeChoice, type ClaudeSettings } from "../api";

export const MODELS: { value: ClaudeChoice["model"]; name: string; what: string }[] = [
  { value: null, name: "Default", what: "Claude Code picks for your plan" },
  { value: "fable", name: "Fable", what: "The most capable; uses your limits fastest" },
  { value: "opus", name: "Opus", what: "Very capable and careful" },
  { value: "sonnet", name: "Sonnet", what: "Fast and capable" },
  { value: "haiku", name: "Haiku", what: "Quickest, for simple things" },
];

export const EFFORTS: { value: ClaudeChoice["effort"]; name: string }[] = [
  { value: null, name: "Default" },
  { value: "low", name: "Low" },
  { value: "medium", name: "Medium" },
  { value: "high", name: "High" },
  { value: "xhigh", name: "Extra high" },
  { value: "max", name: "Max" },
];

export function choiceLabel(c: ClaudeChoice | undefined): string {
  if (!c || (!c.model && !c.effort)) return "Default model";
  const model = MODELS.find((m) => m.value === c.model)?.name ?? "Default";
  return c.effort ? `${model} · ${c.effort}` : model;
}

export function ModelPicker({ which, align = "left" }: { which: keyof ClaudeSettings; align?: "left" | "right" }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["claude-settings"], queryFn: api.claudeSettings, staleTime: 60_000 });
  const save = useMutation({
    mutationFn: api.saveClaudeSettings,
    onSuccess: (s) => queryClient.setQueryData(["claude-settings"], s),
  });
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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

  const current = settings.data?.[which];
  const choose = (change: Partial<ClaudeChoice>) => {
    if (!settings.data) return;
    save.mutate({ ...settings.data, [which]: { ...settings.data[which], ...change } });
  };
  const row = (selected: boolean) =>
    `flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left hover:bg-zinc-800 ${selected ? "text-white" : "text-zinc-300"}`;

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Which Claude model, and how much effort"
        className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
      >
        {choiceLabel(current)} ▾
      </button>
      {open && (
        <div
          role="menu"
          className={`animate-pop-up absolute bottom-full z-30 mb-1.5 w-72 rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl ${align === "right" ? "right-0" : "left-0"}`}
        >
          <p className="px-2 pt-1 pb-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-500 uppercase">Model</p>
          {MODELS.map((m) => (
            <button key={m.name} role="menuitemradio" aria-checked={current?.model === m.value} onClick={() => choose({ model: m.value })} className={row(current?.model === m.value)}>
              <span className="w-3 shrink-0 text-sky-400">{current?.model === m.value ? "✓" : ""}</span>
              <span className="text-sm">{m.name}</span>
              <span className="truncate text-xs text-zinc-500">{m.what}</span>
            </button>
          ))}
          <p className="mt-1 border-t border-zinc-800 px-2 pt-2 pb-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-500 uppercase">Effort</p>
          <div className="flex flex-wrap gap-1 px-2 pb-1.5">
            {EFFORTS.map((e) => (
              <button
                key={e.name}
                role="menuitemradio"
                aria-checked={current?.effort === e.value}
                onClick={() => choose({ effort: e.value })}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${current?.effort === e.value ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"}`}
              >
                {e.name}
              </button>
            ))}
          </div>
          <p className="border-t border-zinc-800 px-2 pt-1.5 pb-0.5 text-[11px] leading-snug text-zinc-500">
            Bigger models and more effort use your Claude plan's limits faster. Applies from the next {which === "chat" ? "message" : "job"}.
          </p>
        </div>
      )}
    </div>
  );
}

/** The same choice as two labelled dropdowns, for a page (Claude's work) rather than a chip. */
export function ModelSelects({ which, title }: { which: keyof ClaudeSettings; title: string }) {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ["claude-settings"], queryFn: api.claudeSettings, staleTime: 60_000 });
  const save = useMutation({
    mutationFn: api.saveClaudeSettings,
    onSuccess: (s) => queryClient.setQueryData(["claude-settings"], s),
  });
  const current = settings.data?.[which];
  const choose = (change: Partial<ClaudeChoice>) => {
    if (settings.data) save.mutate({ ...settings.data, [which]: { ...settings.data[which], ...change } });
  };
  const select =
    "rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100 hover:border-zinc-500 disabled:opacity-50";
  const model = MODELS.find((m) => m.value === (current?.model ?? null));
  return (
    <section aria-label={title} className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
      <h2 className="text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">{title}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Model
          <select
            className={select}
            disabled={!settings.data}
            value={current?.model ?? ""}
            onChange={(e) => choose({ model: (e.target.value || null) as ClaudeChoice["model"] })}
          >
            {MODELS.map((m) => (
              <option key={m.name} value={m.value ?? ""}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Effort
          <select
            className={select}
            disabled={!settings.data}
            value={current?.effort ?? ""}
            onChange={(e) => choose({ effort: (e.target.value || null) as ClaudeChoice["effort"] })}
          >
            {EFFORTS.map((e) => (
              <option key={e.name} value={e.value ?? ""}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        {save.isSuccess && !save.isPending && <span className="pb-1.5 text-xs text-emerald-400">Saved</span>}
      </div>
      <p className="max-w-xs text-[11px] leading-snug text-zinc-500">
        {model?.what}. Bigger models and more effort use your plan's limits faster; each run's log says which model did the work.
      </p>
    </section>
  );
}
