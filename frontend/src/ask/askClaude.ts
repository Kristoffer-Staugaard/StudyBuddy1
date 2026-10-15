// Copying a StudyBuddy prompt, filled in, to paste into a Claude Desktop chat. The text comes from
// the connector itself (the same message Claude Desktop's + menu sends), so the two never differ.

import { api } from "../api";

/** Put a prompt's filled-in message on the clipboard. Throws the backend's message if something's missing. */
export async function copyPrompt(name: string, args: Record<string, string>) {
  const { text } = await api.renderPrompt(name, args);
  await navigator.clipboard.writeText(text);
}

export const COPIED = "Copied: paste it into a Claude Desktop chat";
