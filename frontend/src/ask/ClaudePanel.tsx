// The Claude panel: a chat beside the page (a full-screen sheet on phones). Answers render like
// your notes (Markdown, maths), and StudyBuddy links in them open here in the app. Loaded only
// when first opened: it brings the notes renderer along.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { EditorContent, useEditor } from "@tiptap/react";
import "katex/dist/katex.min.css";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "react-router";

import { api, claudePhotoUrl, type ClaudeChatSummary } from "../api";
import { useConfirm } from "../components/Confirm";
import { notesExtensions } from "../workspace/notesMarkdown";
import { isImage } from "../workspace/PhotosPanel";
import { useClaude, type ChatMessage } from "./ClaudeProvider";
import { PromptMenu } from "./PromptMenu";

// What Claude is doing, from the StudyBuddy tool it's using.
const DOING: Record<string, string> = {
  overview: "Looking at where you stand",
  list_sheets: "Finding the sheets",
  get_sheet: "Reading the sheet",
  list_material: "Looking through the course material",
  search_material: "Searching the course material",
  find_in_book: "Opening the textbook",
  read_pages: "Reading pages",
  get_my_work: "Reading your answer",
  update_exercise: "Updating your progress",
  add_exercises: "Adding exercises",
  create_practice_set: "Making a practice set",
  add_practice_problems: "Adding practice problems",
  revise_practice_problem: "Fixing a practice problem",
  record_practice_check: "Recording a check",
  sheet_topics: "Matching the sheet to topics",
  set_watch_first: "Choosing videos",
  find_videos: "Finding videos",
  video_transcript: "Watching a video",
  list_practice_sets: "Looking at your practice sets",
  notes_overview: "Looking at your notes",
  get_topic: "Reading a topic",
  create_topic: "Making a topic",
  update_topic: "Updating a topic",
  add_notes: "Writing notes",
  revise_note: "Fixing a note",
  record_check: "Recording a check",
  finish_lecture: "Finishing a lecture's notes",
  run_python: "Running Python",
};
const doing = (tool: string) => DOING[tool] ?? `Using ${tool}`;

const STARTERS = ["What should I work on now?", "What am I behind on?", "What's due this week?"];

export default function ClaudePanel() {
  const { open, setOpen, messages, chatId, busy, screen, send, stop, newChat, openChat } = useClaude();
  const [history, setHistory] = useState(false);
  const here = useQuery({
    queryKey: ["claude-chats", screen?.key ?? ""],
    queryFn: () => api.claudeChats(screen!.key),
    enabled: !!screen?.key && messages.length === 0,
  });
  const status = useQuery({ queryKey: ["claude-status"], queryFn: api.claudeStatus, staleTime: 60_000 });
  const [draft, setDraft] = useState("");
  const photos = usePhotos();
  const [dropping, setDropping] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();
  const last = messages.at(-1);

  // Braces: these return nothing (scrollIntoView may return a promise, which React would take for a cleanup).
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages]);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true }); // each time it slides in (it stays mounted)
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      if (history) setHistory(false);
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, history, setOpen]);

  const submit = (text = draft) => {
    const images = photos.ready;
    if ((!text.trim() && !images.length) || busy || photos.uploading) return;
    send(text.trim(), { images });
    setDraft("");
    photos.clear();
  };

  // Links into StudyBuddy (the tools write them for the dev server's address) open in the app.
  const followLink = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a?.href) return;
    e.preventDefault();
    const url = new URL(a.href);
    if (url.hostname === "localhost" || url.origin === location.origin) {
      navigate(url.pathname + url.search + url.hash);
      if (window.matchMedia("(max-width: 1023px)").matches) setOpen(false); // the panel covers the page on phones
    } else window.open(url.href, "_blank", "noopener");
  };

  return (
    <div
      className="relative flex h-full flex-col bg-[#0f131a]"
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.kind === "file")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        photos.add([...e.dataTransfer.files]);
      }}
    >
      {dropping && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-sky-500 bg-sky-950/60 text-sm text-sky-100">
          Drop a photo to send it to Claude
        </div>
      )}
      <header className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Claude</h2>
          <p className="truncate text-xs text-zinc-500" title={screen?.label}>
            {screen ? `Looking at ${screen.label}` : "Your tutor, with all your course material"}
          </p>
        </div>
        <button
          onClick={() => setHistory(!history)}
          aria-pressed={history}
          disabled={busy}
          className={`rounded-md px-2 py-1 text-[13px] hover:bg-zinc-800 hover:text-white disabled:opacity-30 ${history ? "bg-zinc-800 text-white" : "text-zinc-400"}`}
        >
          History
        </button>
        {(messages.length > 0 || history) && (
          <button
            onClick={() => {
              newChat();
              setHistory(false);
            }}
            className="rounded-md px-2 py-1 text-[13px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            New chat
          </button>
        )}
        <button
          onClick={() => setOpen(false)}
          aria-label="Close Claude"
          className="flex size-9 items-center justify-center rounded-lg text-xl text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          ×
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4" onClick={followLink}>
        {status.data && !status.data.installed ? (
          <NotInstalled />
        ) : history ? (
          <History
            screenKey={screen?.key}
            current={chatId}
            onOpen={(id) => {
              void openChat(id).then(() => setHistory(false));
            }}
          />
        ) : messages.length === 0 ? (
          <div className="flex flex-col gap-2 pt-2">
            <p className="text-sm text-zinc-400">
              Ask anything about your courses. Claude can read your slides, sheets, textbooks and your own answers, and keeps to each
              course's AI rules.
            </p>
            <div className="mt-2 flex flex-col items-start gap-1.5">
              {(screen?.suggestions ?? STARTERS).map((s) => (
                <button
                  key={s}
                  onClick={() => submit(s)}
                  className="rounded-full border border-zinc-700 px-3 py-1.5 text-left text-[13px] text-zinc-300 hover:border-zinc-500 hover:text-white"
                >
                  {s}
                </button>
              ))}
            </div>
            {here.data && here.data.length > 0 && (
              <div className="mt-5 flex flex-col gap-1.5">
                <h3 className="text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">Earlier chats here</h3>
                {here.data.slice(0, 3).map((c) => (
                  <ChatRow key={c.id} chat={c} onOpen={() => void openChat(c.id)} />
                ))}
                {here.data.length > 3 && (
                  <button onClick={() => setHistory(true)} className="self-start text-[13px] text-sky-400 hover:underline">
                    All {here.data.length}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {messages.map((m) => (m.role === "user" ? <UserMessage key={m.id} m={m} /> : <Answer key={m.id} m={m} busy={busy && m === last} />))}
          </div>
        )}
        <div ref={end} />
      </div>

      <form
        hidden={history}
        className="shrink-0 border-t border-zinc-800 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {photos.items.length > 0 && <PhotoTray photos={photos} />}
        <div className="flex items-end gap-1 rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 focus-within:border-zinc-500">
          <PromptMenu />
          <AttachButton onPick={photos.add} disabled={busy || photos.items.length >= MAX_PHOTOS} />
          <textarea
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files].filter(isImage);
              if (!files.length) return;
              e.preventDefault(); // the photo, not its file name as text
              photos.add(files);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={Math.min(6, Math.max(1, draft.split("\n").length))}
            placeholder={busy ? "Claude is answering…" : photos.items.length ? "Ask about the photo…" : "Ask Claude…"}
            aria-label="Message to Claude"
            className="max-h-40 min-h-[34px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none placeholder:text-zinc-500"
          />
          {busy ? (
            <button type="button" onClick={stop} className="rounded-lg border border-zinc-600 px-3 py-1.5 text-sm text-zinc-200 hover:border-zinc-400">
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!draft.trim() && !photos.ready.length) || photos.uploading}
              className="rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 enabled:hover:bg-white disabled:opacity-30"
            >
              Send
            </button>
          )}
        </div>
        <p className="mt-1.5 px-1 text-[11px] text-zinc-600">Uses your Claude plan's usage, like Claude Desktop. Shift+Enter for a new line; paste or drop a photo to ask about it.</p>
      </form>
    </div>
  );
}

/** Saved chats: those started on this screen first, then the rest, latest first. */
function History({ screenKey, current, onOpen }: { screenKey?: string; current: number | null; onOpen: (id: number) => void }) {
  const chats = useQuery({ queryKey: ["claude-chats", "all"], queryFn: () => api.claudeChats() });
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const { newChat } = useClaude();
  if (chats.isPending) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (chats.error) return <p className="text-sm text-rose-400">{chats.error.message}</p>;
  if (chats.data.length === 0) return <p className="text-sm text-zinc-400">No chats yet. They're saved here as you go.</p>;

  const remove = async (c: ClaudeChatSummary) => {
    if (!(await confirm(`Delete the chat “${c.title}”?`, { action: "Delete", danger: true }))) return;
    await api.deleteClaudeChat(c.id);
    if (c.id === current) newChat();
    void queryClient.invalidateQueries({ queryKey: ["claude-chats"] });
  };
  const hereChats = screenKey ? chats.data.filter((c) => c.key === screenKey) : [];
  const rest = chats.data.filter((c) => !hereChats.includes(c));
  return (
    <div className="flex flex-col gap-4">
      {[
        { title: "Started here", list: hereChats },
        { title: hereChats.length ? "Other chats" : "Recent chats", list: rest },
      ].map(
        (g) =>
          g.list.length > 0 && (
            <section key={g.title} className="flex flex-col gap-1.5">
              <h3 className="text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">{g.title}</h3>
              {g.list.map((c) => (
                <ChatRow key={c.id} chat={c} current={c.id === current} onOpen={() => onOpen(c.id)} onDelete={() => void remove(c)} />
              ))}
            </section>
          ),
      )}
      {chats.data.length === 30 && <p className="text-xs text-zinc-600">The latest 30.</p>}
    </div>
  );
}

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
};

function ChatRow({ chat: c, current, onOpen, onDelete }: { chat: ClaudeChatSummary; current?: boolean; onOpen: () => void; onDelete?: () => void }) {
  return (
    <div className={`group flex items-start rounded-lg border ${current ? "border-sky-800 bg-sky-950/30" : "border-zinc-800 hover:border-zinc-600"}`}>
      <button onClick={onOpen} className="press-card min-w-0 flex-1 px-3 py-2 text-left">
        <span className="block truncate text-sm">{c.title}</span>
        <span className="block truncate text-xs text-zinc-500">
          {when(c.updated_at)} · {c.messages} message{c.messages === 1 ? "" : "s"}
          {c.context_label && ` · ${c.context_label.split(" · ")[0]}`}
        </span>
      </button>
      {onDelete && (
        <button
          onClick={onDelete}
          aria-label={`Delete the chat “${c.title}”`}
          className="m-1 rounded px-2 py-1 text-zinc-600 opacity-0 group-hover:opacity-100 hover:bg-zinc-800 hover:text-rose-400 focus:opacity-100"
        >
          ×
        </button>
      )}
    </div>
  );
}

function UserMessage({ m }: { m: ChatMessage }) {
  const [zoom, setZoom] = useState<string | null>(null);
  return (
    <div className="ml-8 flex flex-col items-end gap-1.5 self-end">
      {m.images && m.images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5">
          {m.images.map((id) => (
            <button key={id} onClick={() => setZoom(id)} aria-label="Show the photo larger" className="press-card overflow-hidden rounded-xl border border-zinc-700">
              <img src={claudePhotoUrl(id)} alt="Photo sent to Claude" className="max-h-40 max-w-56 object-cover" />
            </button>
          ))}
        </div>
      )}
      {(m.label ?? m.text) && (
        <div className="rounded-2xl rounded-br-md bg-[#1a2230] px-3.5 py-2 text-sm whitespace-pre-wrap" title={m.label ? m.text : undefined}>
          {m.label ?? m.text}
        </div>
      )}
      {zoom && (
        <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6" onClick={() => setZoom(null)}>
          <img src={claudePhotoUrl(zoom)} alt="Photo sent to Claude" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}

// --- Photos to send ---------------------------------------------------------------------------

const MAX_PHOTOS = 4;

interface Attached {
  key: number;
  name: string;
  id?: string; // once uploaded
  error?: string;
}

let photoKey = 0;

/** Photos waiting to go with the next message: each uploads as soon as it's added. */
function usePhotos() {
  const [items, setItems] = useState<Attached[]>([]);
  const count = useRef(0); // how many are attached, for adding in a row before React re-renders
  count.current = items.length;
  const add = (files: File[]) => {
    const room = Math.max(0, MAX_PHOTOS - count.current);
    const added = files.filter(isImage).slice(0, room).map((f) => ({ key: ++photoKey, name: f.name, file: f }));
    if (!added.length) return;
    count.current += added.length;
    setItems((current) => [...current, ...added.map(({ key, name }) => ({ key, name }))]);
    for (const a of added) {
      api
        .uploadClaudePhoto(a.file)
        .then((p) => setItems((list) => list.map((x) => (x.key === a.key ? { ...x, id: p.id } : x))))
        .catch((e: unknown) => setItems((list) => list.map((x) => (x.key === a.key ? { ...x, error: e instanceof Error ? e.message : String(e) } : x))));
    }
  };
  return {
    items,
    add,
    remove: (key: number) => setItems((list) => list.filter((x) => x.key !== key)),
    clear: () => setItems([]),
    ready: items.flatMap((x) => (x.id ? [x.id] : [])),
    uploading: items.some((x) => !x.id && !x.error),
  };
}

function PhotoTray({ photos }: { photos: ReturnType<typeof usePhotos> }) {
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {photos.items.map((p) => (
        <div key={p.key} className="animate-pop-up relative size-16 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900" title={p.error ?? p.name}>
          {p.id ? (
            <img src={claudePhotoUrl(p.id)} alt={p.name} className="size-full object-cover" />
          ) : p.error ? (
            <span className="flex size-full items-center justify-center p-1 text-center text-[10px] leading-tight text-rose-300">Couldn't add</span>
          ) : (
            <span className="flex size-full animate-pulse items-center justify-center bg-zinc-800 text-[10px] text-zinc-400">Adding…</span>
          )}
          <button
            type="button"
            onClick={() => photos.remove(p.key)}
            aria-label={`Remove ${p.name}`}
            className="absolute top-0.5 right-0.5 flex size-5 items-center justify-center rounded-full bg-black/70 text-xs text-white hover:bg-black"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

function AttachButton({ onPick, disabled }: { onPick: (files: File[]) => void; disabled: boolean }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => picker.current?.click()}
        disabled={disabled}
        aria-label="Add a photo"
        title="Add a photo (or paste / drop one)"
        className="self-end rounded-lg px-2 py-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-30"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12.5l-8.6 8.6a5.5 5.5 0 01-7.8-7.8l8.6-8.6a3.7 3.7 0 015.2 5.2l-8.6 8.6a1.8 1.8 0 01-2.6-2.6l7.9-7.9" />
        </svg>
      </button>
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          onPick([...(e.target.files ?? [])]);
          e.target.value = ""; // the same file can be picked again
        }}
      />
    </>
  );
}

function Answer({ m, busy }: { m: ChatMessage; busy: boolean }) {
  const used = [...new Set(m.tools)];
  return (
    <div className="flex flex-col gap-1.5">
      {m.text && <ChatMarkdown markdown={m.text} />}
      {busy && (
        <p className="flex items-center gap-2 text-[13px] text-zinc-500">
          <span className="size-1.5 animate-pulse rounded-full bg-sky-400" />
          {m.tools.length > 0 ? `${doing(m.tools.at(-1)!)}…` : m.text ? "Writing…" : "Thinking…"}
        </p>
      )}
      {!busy && used.length > 0 && <p className="text-[11px] text-zinc-600">Looked at: {used.map((t) => doing(t).toLowerCase()).join(" · ")}</p>}
      {m.warning && <p className="text-[13px] text-amber-400">{m.warning}</p>}
      {m.error && <p className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-[13px] whitespace-pre-wrap text-rose-300">{m.error}</p>}
    </div>
  );
}

const PROSE =
  "prose prose-sm prose-zinc prose-invert max-w-none focus:outline-none prose-p:my-1.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5 prose-headings:mt-3 prose-headings:mb-1.5 [&_table]:my-2 [&_td]:border [&_th]:border [&_td]:px-2 [&_th]:px-2 [&_td]:border-zinc-700 [&_th]:border-zinc-700 prose-a:text-sky-400";

/** An answer rendered like your notes. One editor per answer, refilled as the text streams in. */
function ChatMarkdown({ markdown }: { markdown: string }) {
  const editor = useEditor({
    extensions: notesExtensions({ images: false }),
    content: markdown,
    contentType: "markdown",
    editable: false,
    editorProps: { attributes: { class: PROSE } },
  });
  useEffect(() => {
    editor?.commands.setContent(markdown, { contentType: "markdown", emitUpdate: false });
  }, [editor, markdown]);
  return <EditorContent editor={editor} />;
}

function NotInstalled() {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-amber-900 bg-[#2a2210] px-4 py-3 text-sm">
      <p className="font-medium">Claude Code isn't installed</p>
      <p className="text-zinc-300">
        The panel runs Claude Code on your Claude plan. Install it from the Terminal app with{" "}
        <code className="rounded bg-black/30 px-1">curl -fsSL https://claude.ai/install.sh | bash</code>, then run{" "}
        <code className="rounded bg-black/30 px-1">~/.local/bin/claude auth login</code> and pick your Claude account.
      </p>
    </div>
  );
}
