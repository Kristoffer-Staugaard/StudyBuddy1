// Sending a StudyBuddy prompt, filled in, to the Claude panel: from the Prompts menu, or from a
// button where something needs doing (e.g. the Notes page's "Make notes with Claude").

import { api } from "../api";
import { useToast } from "../components/Toast";
import { useClaude } from "./ClaudeProvider";

export interface AskItem {
  label: string;
  prompt: string; // the connector's prompt name, e.g. "help_with_exercise"
  args: Record<string, string>;
  newChat?: boolean; // a check: best in a fresh chat
}

/** Send a prompt, filled in, to the Claude panel. */
export function useAsk() {
  const toast = useToast();
  const claude = useClaude();
  return {
    busy: claude.busy,
    send: async (item: AskItem) => {
      if (claude.busy) return toast("Claude is still answering: wait or press Stop first.");
      try {
        const { text } = await api.renderPrompt(item.prompt, item.args);
        claude.send(text, { label: item.label, newChat: item.newChat });
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
      }
    },
  };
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
