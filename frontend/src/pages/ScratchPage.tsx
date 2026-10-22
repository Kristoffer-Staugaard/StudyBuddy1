// Scratch: quick notes, code, drawing and sums that belong to no course or exercise. Nothing has to
// be saved: what you write stays in this browser until you press "Clear scratch" (one scratch at a
// time). "Save" keeps a named copy in StudyBuddy; once saved or opened, Save updates that copy.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useParams } from "react-router";

import { api, type SavedScratch, type ScratchIn } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { useToast } from "../components/Toast";
import { Calculator, CalculatorButton } from "../workspace/Calculator";
import { CodePanel } from "../workspace/CodePanel";
import { NotesEditor } from "../workspace/NotesEditor";
import { ScratchPad, type Mark } from "../workspace/ScratchPad";
import { usePython } from "../workspace/usePython";
import { useR } from "../workspace/useR";

type Tab = "notes" | "code" | "draw";
type Language = "python" | "r";
/** The saved copy the scratch was opened from or last saved as, and what it held then. */
interface Link {
  id: number;
  name: string;
  snapshot: string;
}

// Kept in this browser only (storage may be unavailable: then it lasts while the page is open).
const KEY = {
  tab: "studybuddy:scratch:tab",
  notes: "studybuddy:scratch:notes",
  code: "studybuddy:scratch:code",
  language: "studybuddy:scratch:language",
  drawing: "studybuddy:scratch:drawing",
  link: "studybuddy:scratch:link",
};
function load(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function keep(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // not kept, that's all
  }
}
function loadJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(load(key) || "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

const snapshotOf = (s: ScratchIn) => JSON.stringify([s.notes_md, s.code, s.code_language, s.drawing]);
const isEmpty = (s: ScratchIn) => !s.notes_md.trim() && !s.code.trim() && !s.drawing.length;

/** A name to start from: the notes' first line, else the date and time. */
function suggestName(notes: string): string {
  const first = notes.split("\n").map((l) => l.replace(/^[#>*\-\s]+|[*_`$]/g, "").trim()).find(Boolean);
  if (first) return first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first;
  return `Scratch ${new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}

const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function ScratchPage() {
  const { slug } = useParams();
  const queryClient = useQueryClient();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const saved = useQuery({ queryKey: ["scratches"], queryFn: api.scratches });
  const hasR = sem.data?.courses.some((c) => c.editors.includes("r")) ?? false;
  const py = usePython();
  const r = useR(); // R only starts on the first Run
  const confirm = useConfirm();
  const toast = useToast();

  const [tab, setTab] = useState<Tab>(() => (["notes", "code", "draw"].includes(load(KEY.tab)) ? (load(KEY.tab) as Tab) : "notes"));
  const [notes, setNotes] = useState(() => load(KEY.notes));
  const [code, setCode] = useState(() => load(KEY.code));
  const [language, setLanguage] = useState<Language>(() => (load(KEY.language) === "r" ? "r" : "python"));
  const [drawing, setDrawing] = useState<Mark[]>(() => loadJson<Mark[]>(KEY.drawing, []));
  const [link, setLink] = useState<Link | null>(() => loadJson<Link | null>(KEY.link, null));
  const [fresh, setFresh] = useState(0); // bumped when the whole scratch is replaced: the editors start over
  const [naming, setNaming] = useState<string | null>(null); // the name being typed for a new copy
  const [showSaved, setShowSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const current: ScratchIn = { name: "", notes_md: notes, code, code_language: language, drawing };
  const empty = isEmpty(current);
  const changed = !link || snapshotOf(current) !== link.snapshot;

  const choose = (t: Tab) => {
    setTab(t);
    keep(KEY.tab, t);
  };
  const writeNotes = (md: string) => {
    setNotes(md);
    keep(KEY.notes, md);
  };
  const writeCode = (text: string) => {
    setCode(text);
    keep(KEY.code, text);
  };
  const pickLanguage = (l: Language) => {
    setLanguage(l);
    keep(KEY.language, l === "r" ? "r" : "");
  };
  const linkTo = (l: Link | null) => {
    setLink(l);
    keep(KEY.link, l ? JSON.stringify(l) : "");
  };
  /** Put a whole scratch on the page (opening a saved one, or clearing). */
  const replace = (s: ScratchIn) => {
    writeNotes(s.notes_md);
    writeCode(s.code);
    pickLanguage(s.code_language);
    keep(KEY.drawing, s.drawing.length ? JSON.stringify(s.drawing) : "");
    setDrawing(s.drawing as Mark[]);
    setFresh((n) => n + 1);
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["scratches"] });
  const store = async (save: () => Promise<SavedScratch>, message: (name: string) => string) => {
    setBusy(true);
    try {
      const copy = await save();
      linkTo({ id: copy.id, name: copy.name, snapshot: snapshotOf(copy) });
      setNaming(null);
      toast(message(copy.name));
      void refresh();
    } catch (e) {
      toast(`Couldn't save: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (link) void store(() => api.updateScratch(link.id, { ...current, name: link.name }), (name) => `Saved “${name}”`);
    else setNaming(suggestName(notes));
  };
  const saveAsNew = (e: FormEvent) => {
    e.preventDefault();
    if (!naming?.trim()) return;
    void store(() => api.saveScratch({ ...current, name: naming }), (name) => `Saved as “${name}”`);
  };

  const clear = async () => {
    const kept = link && !changed;
    const message = kept
      ? `Clear the scratch? “${link.name}” stays in your saved scratches.`
      : link
        ? `Clear the scratch? Changes since you last saved “${link.name}” are thrown away.`
        : "Clear the scratch? Its notes, code and drawing are thrown away.";
    if (!(await confirm(message, { action: "Clear", danger: !kept }))) return;
    replace({ name: "", notes_md: "", code: "", code_language: language, drawing: [] });
    linkTo(null);
    setNaming(null);
  };

  const open = async (s: SavedScratch) => {
    if (!empty && changed) {
      const what = link ? `your changes to “${link.name}”` : "what's on the scratch now";
      if (!(await confirm(`Open “${s.name}”? It replaces ${what}, which isn't saved.`, { action: "Open", danger: true }))) return;
    }
    replace(s);
    linkTo({ id: s.id, name: s.name, snapshot: snapshotOf(s) });
    setNaming(null);
    setShowSaved(false);
  };
  const remove = async (s: SavedScratch) => {
    if (!(await confirm(`Delete the saved scratch “${s.name}”?`, { action: "Delete", danger: true }))) return;
    try {
      await api.deleteScratch(s.id);
      if (link?.id === s.id) linkTo(null); // what's on the page stays, just no longer saved anywhere
      void refresh();
    } catch (e) {
      toast(`Couldn't delete: ${(e as Error).message}`);
    }
  };

  const tabs: { id: Tab; label: string; used: boolean }[] = [
    { id: "notes", label: "Notes", used: !!notes.trim() },
    { id: "code", label: language === "r" ? "R" : "Python", used: !!code.trim() },
    { id: "draw", label: "Draw", used: drawing.length > 0 },
  ];
  const copies = saved.data ?? [];
  const quiet = "rounded-lg border px-3 py-1.5 text-sm border-zinc-700 text-zinc-300 disabled:opacity-30 hover:border-zinc-500 hover:text-white";

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col gap-4">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Scratch" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold tracking-tight">
            Scratch
            {link && <span className="ml-2 text-lg font-normal text-zinc-400">· {link.name}</span>}
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Quick notes, code, drawings and sums. It stays here, on this computer, until you clear it. Save it to keep a copy.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setShowSaved(!showSaved)} aria-expanded={showSaved} className={quiet}>
            Saved{copies.length ? ` (${copies.length})` : ""} {showSaved ? "▴" : "▾"}
          </button>
          <button onClick={() => void clear()} disabled={empty && !link} className={quiet}>
            Clear scratch
          </button>
          {link && (
            <button onClick={() => setNaming(`${link.name} (copy)`)} disabled={busy} className={quiet}>
              Save as new…
            </button>
          )}
          <button
            onClick={save}
            disabled={busy || (link ? !changed : empty)}
            title={link ? `Save the changes to “${link.name}”` : "Keep a copy under a name"}
            className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-40 hover:bg-white"
          >
            {busy ? "Saving…" : link && !changed ? "Saved" : "Save"}
          </button>
        </div>
      </header>

      {naming !== null && (
        <form onSubmit={saveAsNew} className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
          <label htmlFor="scratch-name" className="text-sm text-zinc-400">
            Save as
          </label>
          <input
            id="scratch-name"
            autoFocus
            onFocus={(e) => e.target.select()}
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setNaming(null)}
            maxLength={200}
            className={`${inputClass} max-w-sm flex-1`}
          />
          <button type="submit" disabled={busy || !naming.trim()} className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 disabled:opacity-40 hover:bg-white">
            Save
          </button>
          <button type="button" onClick={() => setNaming(null)} className="rounded-md px-2 py-1.5 text-sm text-zinc-500 hover:text-white">
            Cancel
          </button>
        </form>
      )}

      {showSaved && (
        <section aria-label="Saved scratches" className="rounded-lg border border-zinc-800">
          {saved.error ? (
            <p className="p-3 text-sm text-rose-400">{saved.error.message}</p>
          ) : !copies.length ? (
            <p className="p-3 text-sm text-zinc-500">{saved.isPending ? "Loading…" : "Nothing saved yet. Press Save to keep a copy of the scratch."}</p>
          ) : (
            <ul className="divide-y divide-zinc-800">
              {copies.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">
                      {s.name}
                      {link?.id === s.id && <span className="ml-2 text-xs text-sky-400">open now</span>}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {[s.notes_md.trim() && "Notes", s.code.trim() && (s.code_language === "r" ? "R" : "Python"), s.drawing.length && "Drawing"].filter(Boolean).join(" · ") || "Empty"}
                      {" · "}
                      {when.format(new Date(s.updated_at))}
                    </p>
                  </div>
                  <button onClick={() => void open(s)} className="rounded-md border px-2.5 py-1 text-sm border-zinc-700 hover:bg-zinc-800">
                    Open
                  </button>
                  <button onClick={() => void remove(s)} className="rounded-md px-2 py-1 text-sm text-zinc-500 hover:text-rose-400">
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="flex flex-1 flex-col gap-3">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-800">
          <div role="tablist" className="flex gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => choose(t.id)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${
                  tab === t.id ? "font-medium border-white text-white" : "border-transparent text-zinc-500 hover:text-white"
                }`}
              >
                {t.label}
                {t.used && tab !== t.id && <span className="ml-1.5 text-sky-400" aria-label="(has something)">•</span>}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {tab === "code" && hasR && (
              <div className="flex gap-1" aria-label="Language">
                {(["python", "r"] as const).map((l) => (
                  <button
                    key={l}
                    aria-pressed={language === l}
                    onClick={() => pickLanguage(l)}
                    className={`rounded-md px-2 py-1 text-sm ${language === l ? "bg-zinc-800 font-medium text-white" : "text-zinc-500 hover:text-white"}`}
                  >
                    {l === "r" ? "R" : "Python"}
                  </button>
                ))}
              </div>
            )}
            <CalculatorButton />
          </div>
        </div>

        {tab === "notes" && (
          <NotesEditor key={fresh} fill markdown={notes} onChange={writeNotes} label="Scratch notes" placeholder="Write anything…" />
        )}
        {tab === "code" && (
          <CodePanel
            language={language}
            runner={language === "r" ? r : py}
            editorKey={fresh}
            code={code}
            savedOutput=""
            onCodeChange={writeCode}
            onRan={() => {}}
          />
        )}
        {tab === "draw" && <ScratchPad key={fresh} storageKey={KEY.drawing} onChange={setDrawing} />}
        <Calculator />
      </div>
    </div>
  );
}
