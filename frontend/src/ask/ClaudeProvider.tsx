// The Claude panel's state, kept above the pages so a chat survives moving around the app. Pages
// say what's on screen (useClaudeContext), and that goes along with every message, so "give me a
// hint" means this exercise. Claude itself runs in the backend (Claude Code on your Claude plan),
// which also saves every chat, so the panel can reopen it later.

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { api, apiUrl } from "../api";

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string; // what Claude gets (user) or has written so far (assistant)
  label?: string; // shown instead of a long prompt's text, e.g. "Help with exercise 1.5.9ab"
  movedTo?: string; // sent from somewhere new in the chat (Claude was told): where, e.g. "DS820 Exercise sheet 3, exercise 1.5.10"
  tools: string[]; // StudyBuddy tools Claude used for this answer, in order
  images?: string[]; // photos sent with a message (ids)
  model?: string; // who answered, e.g. "Opus 5.5 · high effort"
  error?: string;
  warning?: string;
  done?: boolean;
}

export interface ScreenContext {
  key?: string; // where a chat started here belongs, e.g. "exercise:20": it's offered again here
  label: string; // for Claude and the panel's header, e.g. "DS820 Exercise sheet 3, exercise 1.5.9ab"
  detail?: string; // only for Claude: ids that save it a lookup
  suggestions?: string[]; // starters for an empty chat
  args?: Record<string, string>; // what fills in a prompt's fields here: course, exercise, sheet, topic, practice_set
}

interface SendOptions {
  label?: string;
  newChat?: boolean; // checks want fresh eyes
  images?: string[]; // uploaded photos to send with it
}

interface Claude {
  open: boolean;
  setOpen: (open: boolean) => void;
  messages: ChatMessage[];
  chatId: number | null; // the saved chat on show (null: a new one, not sent yet)
  busy: boolean;
  screen: ScreenContext | null;
  send: (text: string, options?: SendOptions) => void;
  stop: () => void;
  newChat: () => void;
  openChat: (id: number) => Promise<void>;
  setScreen: (screen: ScreenContext | null) => void;
}

const ClaudeContext = createContext<Claude | null>(null);

export function useClaude(): Claude {
  const claude = useContext(ClaudeContext);
  if (!claude) throw new Error("useClaude outside ClaudeProvider");
  return claude;
}

/** Tell the Claude panel what this page shows. */
export function useClaudeContext(screen: ScreenContext | null) {
  const { setScreen } = useClaude();
  const key = JSON.stringify(screen);
  useEffect(() => {
    setScreen(key === "null" ? null : (JSON.parse(key) as ScreenContext));
    return () => setScreen(null);
  }, [key, setScreen]);
}

type StreamEvent =
  | { type: "chat"; id: number }
  | { type: "moved"; place: string }
  | { type: "text"; text: string }
  | { type: "tool"; name: string }
  | { type: "warning"; message: string }
  | { type: "model"; model: string }
  | { type: "done" }
  | { type: "error"; message: string };

/** POST a message and read the server-sent events as they arrive. */
async function streamChat(body: object, onEvent: (e: StreamEvent) => void, signal: AbortSignal) {
  const res = await fetch(apiUrl("/claude/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`The backend answered ${res.status}.`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith("data: ")) onEvent(JSON.parse(part.slice(6)) as StreamEvent);
  }
}

let nextId = 1;

export function ClaudeProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [screen, setScreen] = useState<ScreenContext | null>(null);
  const [chatId, setChatId] = useState<number | null>(null);
  const chat = useRef<number | null>(null); // the same, for send() without re-creating it
  const queryClient = useQueryClient();
  const abort = useRef<AbortController | null>(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  const stop = useCallback(() => abort.current?.abort(), []);
  const showChat = useCallback((id: number | null, ms: ChatMessage[]) => {
    chat.current = id;
    setChatId(id);
    setMessages(ms);
  }, []);
  const newChat = useCallback(() => {
    abort.current?.abort();
    showChat(null, []);
  }, [showChat]);
  const openChat = useCallback(
    async (id: number) => {
      if (abort.current) return;
      const c = await api.claudeChat(id);
      showChat(
        c.id,
        c.items.map((m) => ({ id: nextId++, role: m.role, text: m.text, label: m.label ?? undefined, movedTo: m.moved_to ?? undefined, tools: m.tools, images: m.images, model: m.model ?? undefined, error: m.error ?? undefined, done: true })),
      );
      setOpen(true);
    },
    [showChat],
  );

  const send = useCallback((text: string, options: SendOptions = {}) => {
    const images = options.images ?? [];
    if (abort.current || (!text.trim() && !images.length)) return; // one answer at a time
    if (options.newChat) showChat(null, []);
    setOpen(true);
    const answerId = nextId + 1;
    setMessages((ms) => [
      ...ms,
      { id: nextId++, role: "user", text, label: options.label, tools: [], images },
      { id: nextId++, role: "assistant", text: "", tools: [] },
    ]);
    const update = (change: (m: ChatMessage) => Partial<ChatMessage>, id = answerId) =>
      setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, ...change(m) } : m)));

    const s = screenRef.current;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    streamChat(
      {
        message: text,
        chat_id: chat.current,
        context: s ? [s.label, s.detail].filter(Boolean).join(" · ") : "",
        key: s?.key ?? "",
        label: options.label,
        images,
      },
      (e) => {
        if (e.type === "chat") {
          chat.current = e.id;
          setChatId(e.id);
        }
        else if (e.type === "moved") update(() => ({ movedTo: e.place }), answerId - 1); // the question, just before the answer
        else if (e.type === "text") update((m) => ({ text: m.text + e.text }));
        else if (e.type === "tool") update((m) => ({ tools: [...m.tools, e.name] }));
        else if (e.type === "warning") update(() => ({ warning: e.message }));
        else if (e.type === "model") update(() => ({ model: e.model }));
        else if (e.type === "error") update(() => ({ error: e.message, done: true }));
        else if (e.type === "done") update(() => ({ done: true }));
      },
      controller.signal,
    )
      .catch((err: unknown) => {
        const stopped = err instanceof DOMException && err.name === "AbortError";
        update(() => (stopped ? { done: true, warning: "Stopped." } : { done: true, error: err instanceof Error ? err.message : String(err) }));
      })
      .finally(() => {
        abort.current = null;
        setBusy(false);
        void queryClient.invalidateQueries({ queryKey: ["claude-chats"] });
      });
  }, [showChat, queryClient]);

  const value = useMemo(
    () => ({ open, setOpen, messages, chatId, busy, screen, send, stop, newChat, openChat, setScreen }),
    [open, messages, chatId, busy, screen, send, stop, newChat, openChat],
  );
  return <ClaudeContext.Provider value={value}>{children}</ClaudeContext.Provider>;
}
