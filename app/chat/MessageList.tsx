import type { Ref } from "react";
import type { Entry } from "../../lib/chat-history";
import styles from "../chat.module.css";

type MessageListProps = {
  entries: Entry[];
  agentLabel: string;
  sending: boolean;
  conversationEnd: Ref<HTMLDivElement>;
};

export function MessageList({
  entries,
  agentLabel,
  sending,
  conversationEnd,
}: MessageListProps) {
  return (
    <div className={styles.conversation}>
      <div className={styles.transcript} role="log" aria-label="대화 내용">
        {entries.map(({ id, kind, text }) => (
          <article key={id} className={styles.entry} data-kind={kind}>
            {kind !== "user" && (
              <span
                className={
                  kind === "error" ? styles.errorMark : styles.brandMark
                }
                aria-hidden="true"
              >
                {kind === "error" ? "!" : null}
              </span>
            )}
            <div className={styles.entryLabel}>
              {kind === "user" ? "나" : kind === "error" ? "오류" : agentLabel}
            </div>
            <div className={styles.bubble}>{text}</div>
          </article>
        ))}
        {sending && (
          <div className={styles.pending}>
            <span className={styles.pendingDot} aria-hidden="true" />
            답변을 기다리는 중…
          </div>
        )}
        <div ref={conversationEnd} />
      </div>
    </div>
  );
}
