// "Ask Claude" where you work: each entry sends a StudyBuddy prompt, already filled in for what's on
// screen (this exercise, this course, this topic), to the Claude panel. Copy puts the same message
// on the clipboard instead, for Claude Desktop.

import { useEffect, useRef, useState } from "react";

import { api } from "../api";
import { useToast } from "../components/Toast";
import { COPIED, copyPrompt } from "./askClaude";
import { useClaude } from "./ClaudeProvider";

export interface AskItem {
  label: string;
  prompt: string; // the connector's prompt name, e.g. "help_with_exercise"
  args: Record<string, string>;
  newChat?: boolean; // a check: best in a fresh chat
}

/** Send a prompt to the Claude panel, or copy it. */
export function useAsk() {
  const toast = useToast();
  const claude = useClaude();
  const report = (e: unknown) => toast(e instanceof Error ? e.message : String(e));
  return {
    busy: claude.busy,
    send: async (item: AskItem) => {
      if (claude.busy) return toast("Claude is still answering: wait or press Stop first.");
      try {
        const { text } = await api.renderPrompt(item.prompt, item.args);
        claude.send(text, { label: item.label, newChat: item.newChat });
      } catch (e) {
        report(e);
      }
    },
    copy: async (item: Pick<AskItem, "prompt" | "args" | "newChat">) => {
      try {
        await copyPrompt(item.prompt, item.args);
        toast(item.newChat ? "Copied: paste it into a NEW Claude Desktop chat" : COPIED);
      } catch (e) {
        report(e);
      }
    },
  };
}

export function AskClaudeMenu({ items }: { items: AskItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const ask = useAsk();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-[7px] border border-zinc-700 px-2.5 py-1 text-[13px] text-zinc-300 hover:border-zinc-500 hover:text-white"
      >
        Ask Claude <span className="text-zinc-500">▾</span>
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-30 mt-1 w-80 rounded-xl border border-zinc-700 bg-zinc-900 p-1 text-sm shadow-xl">
          {items.map((item) => (
            <div key={item.label} className="flex items-center rounded-md hover:bg-zinc-800">
              <button
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  void ask.send(item);
                }}
                className="min-w-0 flex-1 px-3 py-1.5 text-left"
              >
                {item.label}
                {item.newChat && <span className="text-zinc-500"> · new chat</span>}
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  void ask.copy(item);
                }}
                aria-label={`Copy “${item.label}” for Claude Desktop`}
                title="Copy for Claude Desktop"
                className="mr-1 rounded px-1.5 py-0.5 text-xs text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200"
              >
                Copy
              </button>
            </div>
          ))}
          <p className="border-t border-zinc-800 px-3 pt-1.5 pb-1 text-xs text-zinc-500">Opens in the Claude panel. Copy is for Claude Desktop.</p>
        </div>
      )}
    </div>
  );
}

/** One prompt as a small inline button, e.g. in a hint strip. */
export function AskPromptButton({ children = "Ask Claude", ...item }: AskItem & { children?: string }) {
  const ask = useAsk();
  return (
    <button
      onClick={() => void ask.send(item)}
      className="ml-1 rounded-md border border-current/30 px-2 py-0.5 text-xs whitespace-nowrap hover:border-current/60"
    >
      {children}
    </button>
  );
}
