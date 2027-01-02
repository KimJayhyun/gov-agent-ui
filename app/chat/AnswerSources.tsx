import type { Source } from "../../lib/sources";
import styles from "../chat.module.css";

export function AnswerSources({ sources }: { sources: Source[] }) {
  return (
    <section className={styles.sources} aria-label="답변 출처">
      <strong>출처 {sources.length}건</strong>
      {sources.map((source, index) => {
        const pages = [...new Set([source.start_page, source.end_page].filter(Boolean))].join("–");
        const title = source.document_title ?? source.label ?? "참고 자료";
        const info = [source.collection_name, source.label !== title && source.label, pages && `${pages}쪽`]
          .filter(Boolean).join(" · ");
        const heading = <>{source.ref != null && <b>[{source.ref}] </b>}{title}{info && <small>{info}</small>}</>;
        const links = [
          ["원문", source.url], ["미리보기", source.preview_url], ["다운로드", source.download_url],
        ].filter(([, href]) => href);
        if (!source.snippet && !links.length) return <div key={index}>{heading}</div>;
        return (
          <details key={index}>
            <summary>{heading}</summary>
            {source.snippet && <p>{source.snippet}</p>}
            {links.map(([name, href]) => (
              <a key={name} href={href} target="_blank" rel="noopener noreferrer">{name} ↗</a>
            ))}
          </details>
        );
      })}
    </section>
  );
}
