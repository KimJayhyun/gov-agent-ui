import { AnswerSources } from "./AnswerSources";
import { useEffect, useRef } from "react";
import type { Entry } from "../../lib/chat-history";
import { AgentAnswer } from "./AgentAnswer";
import styles from "../chat.module.css";

type MessageListProps = {
  entries: Entry[];
  agentLabel: string;
  sending: boolean;
  partial?: string;
  progress?: string;
  activeId: string | null;
};

export function MessageList({
  entries,
  agentLabel,
  sending,
  partial,
  progress,
  activeId,
}: MessageListProps) {
  const conversationEnd = useRef<HTMLDivElement>(null);

  const followReply = useRef(true);
  useEffect(() => {
    followReply.current = true;
  }, [activeId]);

  useEffect(() => {
    if (sending) followReply.current = true;
  }, [sending]);

  useEffect(() => {
    if (entries.length > 0 && followReply.current) {
      conversationEnd.current?.scrollIntoView({ block: "end" });
    }
  }, [activeId, entries.length, sending, partial]);

  return (
    <div className={styles.conversation} onScroll={({ currentTarget }) => {
      const { scrollHeight, scrollTop, clientHeight } = currentTarget;
      followReply.current = scrollHeight - scrollTop - clientHeight < 64;
    }}>
      <div className={styles.transcript} role="log" aria-label="대화 내용">
        {entries.map(({ id, kind, text, sources }) => (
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
            {kind === "agent" && !!sources?.length && <AnswerSources sources={sources} />}
          </article>
        ))}
        {sending && (
          <div className={styles.pending}>
            <span className={styles.pendingDot} aria-hidden="true" />
            {progress ?? (partial ? "응답 처리 중…" : "답변을 기다리는 중…")}
          </div>
        )}
        <div ref={conversationEnd} />
      </div>
    </div>
  );
}
