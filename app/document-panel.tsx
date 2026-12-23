import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { memo } from "react";
import type { DocumentView } from "./use-documents";
import styles from "./document-panel.module.css";

const MarkdownBody = memo(function MarkdownBody({ text }: { text: string }) {
  return (
    <article className={styles.paper}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
        img: ({ alt }) => <span>{alt}</span>,
        a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
      }}>{text}</Markdown>
    </article>
  );
});

function title(text: string, index: number) {
  return text.match(/^#{1,6}[ \t]+(.+)$/m)?.[1].trim() || `문서 ${index + 1}`;
}

export function DocumentPanel({ view, onChange }: {
  view: DocumentView;
  onChange: (change: Partial<Pick<DocumentView, "selected" | "open">>) => void;
}) {
  const text = view.documents.get(view.selected) ?? "";
  return (
    <section className={styles.documentPanel} aria-label="문서 미리보기"
      onKeyDown={event => { if (event.key === "Escape") onChange({ open: false }); }}>
      <header className={styles.documentBar}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h6" />
        </svg>
        {view.documents.size > 1 ? (
          <select aria-label="문서 선택" value={view.selected} onChange={event => onChange({ selected: event.target.value })}>
            {[...view.documents].map(([id, body], index) => <option key={id} value={id}>{title(body, index)}</option>)}
          </select>
        ) : <strong>{title(text, 0)}</strong>}
        <button type="button" aria-label="문서 닫기" onClick={() => onChange({ open: false })}>
          <svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M4 4l12 12M4 16L16 4" />
          </svg>
        </button>
      </header>
      <div className={styles.documentScroll} key={JSON.stringify([view.turnId, view.selected])} tabIndex={0}>
        <MarkdownBody text={text} />
      </div>
    </section>
  );
}
