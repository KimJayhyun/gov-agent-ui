import { useEffect, useRef } from "react";
import type { Entry } from "../../lib/chat-history";
import { AgentAnswer } from "./AgentAnswer";
import styles from "../chat.module.css";

type MessageListProps = {
  entries: Entry[];
  agentLabel: string;
  sending: boolean;
  activeId: string | null;
};

export function MessageList({
  entries,
  agentLabel,
  sending,
  activeId,
}: MessageListProps) {
  const conversationEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (entries.length > 0) {
      conversationEnd.current?.scrollIntoView({ block: "end" });
    }
  }, [activeId, entries.length, sending]);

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
            <div className={styles.bubble}>
              {kind === "agent" ? <AgentAnswer text={text} /> : text}
            </div>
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
