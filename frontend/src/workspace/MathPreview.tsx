// Renders Markdown with LaTeX: $inline$ and $$display$$ math via KaTeX. Also used for tutor
// answers later, so both look the same.

import "katex/dist/katex.min.css";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

export function MathPreview({ markdown }: { markdown: string }) {
  if (!markdown.trim()) {
    return <p className="text-sm text-zinc-400">The preview of your notes appears here.</p>;
  }
  return (
    <div className="prose prose-sm prose-zinc dark:prose-invert max-w-none">
      <ReactMarkdown remarkPlugins={[remarkMath, remarkGfm]} rehypePlugins={[[rehypeKatex, { throwOnError: false }]]}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
