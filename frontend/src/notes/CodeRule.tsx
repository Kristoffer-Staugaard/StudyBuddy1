// A programming course's cheat-sheet rule: Python code, coloured like the code blocks in notes;
// and its "what it lets you do" text, with `inline code`.

import hljs from "highlight.js/lib/core";
import python from "highlight.js/lib/languages/python";

hljs.registerLanguage("python", python);

export function CodeRule({ code }: { code: string }) {
  // highlight.js escapes the code itself, so its HTML is safe to insert.
  const html = hljs.highlight(code, { language: "python" }).value;
  return (
    <pre className="code-rule overflow-x-auto font-mono text-[13px] leading-snug whitespace-pre-wrap text-zinc-100">
      <code dangerouslySetInnerHTML={{ __html: html }} />
    </pre>
  );
}

/** Short text with `inline code` in it ("what it lets you do" in a programming course). */
export function InlineCode({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((piece, i) =>
        piece.length > 2 && piece.startsWith("`") && piece.endsWith("`") ? (
          <code key={i} className="rounded bg-zinc-800 px-1 py-px font-mono text-[12.5px] text-zinc-100">
            {piece.slice(1, -1)}
          </code>
        ) : (
          piece
        ),
      )}
    </>
  );
}
