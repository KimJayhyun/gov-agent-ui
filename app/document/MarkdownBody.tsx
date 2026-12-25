import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import styles from "../document-panel.module.css";

export const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  return (
    <article className={styles.paper}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
        img: ({ alt }) => <span>{alt}</span>,
        a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
      }}>{text}</Markdown>
    </article>
  );
});
