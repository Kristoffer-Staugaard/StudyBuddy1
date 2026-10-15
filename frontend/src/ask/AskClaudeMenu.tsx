// "Ask Claude" where you work: each entry copies a StudyBuddy prompt already filled in for what's on
// screen (this exercise, this course, this topic), to paste into a Claude Desktop chat.

import { useEffect, useRef, useState } from "react";

import { useToast } from "../components/Toast";
import { COPIED, copyPrompt } from "./askClaude";

export interface AskItem {
  label: string;
  prompt: string; // the connector's prompt name, e.g. "help_with_exercise"
  args: Record<string, string>;
  newChat?: boolean; // a check: best in a fresh chat
}

function useCopy() {
  const toast = useToast();
  return async (item: Pick<AskItem, "prompt" | "args" | "newChat">) => {
    try {
      await copyPrompt(item.prompt, item.args);
      toast(item.newChat ? "Copied: paste it into a NEW Claude Desktop chat" : COPIED);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
}

export function AskClaudeMenu({ items }: { items: AskItem[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const copy = useCopy();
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
        <div role="menu" className="absolute top-full right-0 z-30 mt-1 w-72 rounded-xl border border-zinc-700 bg-zinc-900 p-1 text-sm shadow-xl">
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void copy(item);
              }}
              className="block w-full rounded-md px-3 py-1.5 text-left hover:bg-zinc-800"
            >
              {item.label}
              {item.newChat && <span className="text-zinc-500"> · new chat</span>}
            </button>
          ))}
          <p className="border-t border-zinc-800 px-3 pt-1.5 pb-1 text-xs text-zinc-500">Copies the message to paste into Claude Desktop.</p>
        </div>
      )}
    </div>
  );
}

/** One prompt as a small inline button, e.g. in a hint strip. */
export function CopyPromptButton({ prompt, args, newChat, children = "Copy message" }: Omit<AskItem, "label"> & { children?: string }) {
  const copy = useCopy();
  return (
    <button
      onClick={() => void copy({ prompt, args, newChat })}
      className="ml-1 rounded-md border border-current/30 px-2 py-0.5 text-xs whitespace-nowrap hover:border-current/60"
    >
      {children}
    </button>
  );
}
