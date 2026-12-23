import { memo } from "react";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { answerMath } from "./answerMath";
import "katex/dist/katex.min.css";

export const AgentAnswer = memo(function AgentAnswer({ text }: { text: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, answerMath, remarkBreaks]}
      rehypePlugins={[rehypeKatex]}
      components={{ img: ({ alt }) => alt }}
    >
      {text}
    </Markdown>
  );
});
