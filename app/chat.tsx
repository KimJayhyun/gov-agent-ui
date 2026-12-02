"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { ChatRequest, ChatResponse } from "../lib/chat-contract";
import { chatFixtures } from "../lib/chat-fixtures";
import styles from "./chat.module.css";

const examples = [
  { label: "일반 질문", message: chatFixtures.completed.request.message },
  { label: "되묻기", message: chatFixtures.inputRequired.request.message },
  { label: "작업 실패", message: chatFixtures.taskFailed.request.message },
];

type Entry = {
  id: number;
  kind: "user" | "agent" | "error";
  text: string;
};

type ChatContext = {
  contextId: string;
  pendingTaskId?: string;
};

async function sendFixtureMessage(request: ChatRequest): Promise<ChatResponse> {
  await new Promise<void>((resolve) => setTimeout(resolve, 450));

  const { message, taskId } = request;
  const contextId = request.contextId ?? crypto.randomUUID();
  if (message === "/upstream-error") {
    return chatFixtures.upstreamError.response;
  }
  if (message === chatFixtures.taskFailed.request.message) {
    return {
      ...chatFixtures.taskFailed.response,
      contextId,
      taskId: taskId ?? crypto.randomUUID(),
    };
  }
  if (taskId) {
    return {
      ...chatFixtures.resumed.response,
      contextId,
      taskId,
      text: message === chatFixtures.resumed.request.message
        ? chatFixtures.resumed.response.text
        : `${message}\n\n입력하신 답변을 반영했습니다.`,
    };
  }
  if (message === chatFixtures.inputRequired.request.message) {
    return { ...chatFixtures.inputRequired.response, contextId, taskId: crypto.randomUUID() };
  }
  return {
    ...chatFixtures.completed.response,
    contextId,
    taskId: crypto.randomUUID(),
    text: message === chatFixtures.completed.request.message
      ? chatFixtures.completed.response.text
      : `${chatFixtures.completed.response.text}\n\n${message}`,
  };
}

export function Chat() {
  const [draft, setDraft] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [context, setContext] = useState<ChatContext>();
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const conversationEnd = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<number | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    if (entries.length > 0) {
      conversationEnd.current?.scrollIntoView({ block: "end" });
    }
  }, [entries, sending]);

  async function sendMessage(value: string) {
    const message = value.trim();
    if (!message || activeRequest.current !== null) return;

    const id = ++sequence.current;
    activeRequest.current = id;
    const request: ChatRequest = context?.pendingTaskId
      ? { message, contextId: context.contextId, taskId: context.pendingTaskId }
      : { message, contextId: context?.contextId };

    setEntries((previous) => [...previous, { id, kind: "user", text: message }]);
    setDraft("");
    setSending(true);
    input.current?.focus();

    let response: ChatResponse;
    try {
      response = await sendFixtureMessage(request);
    } catch {
      response = chatFixtures.upstreamError.response;
    }
    if (activeRequest.current !== id) return;

    if ("contextId" in response) {
      setContext({
        contextId: response.contextId,
        pendingTaskId: response.status === "input_required" ? response.taskId : undefined,
      });
    }
    const kind = response.status === "error" ? "error" : "agent";
    const reply: Entry = { id: ++sequence.current, kind, text: response.text };
    setEntries((previous) => [...previous, reply]);
    activeRequest.current = null;
    setSending(false);
  }

  function resetChat() {
    activeRequest.current = null;
    setEntries([]);
    setDraft("");
    setContext(undefined);
    setSending(false);
    input.current?.focus();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(draft);
  }

  function handleInputKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true" />
            <span>Gov Agent</span>
            <span className={styles.mode}>샘플 모드</span>
          </div>
          <button type="button" className={styles.reset} onClick={resetChat}>
            <span aria-hidden="true">+</span> 새 대화
          </button>
        </div>
      </header>

      <main className={styles.main} aria-label="에이전트 채팅">
        {entries.length === 0 ? (
          <section className={styles.welcome} aria-labelledby="welcome-title">
            <div className={styles.welcomeMark} aria-hidden="true">
              <span className={styles.brandMark} />
            </div>
            <h1 id="welcome-title">무엇을 물어볼까요?</h1>
            <p>질문을 직접 입력하거나 아래 예시로 대화를 시작해 보세요.</p>
            <div className={styles.examples}>
              {examples.map(({ label, message }) => (
                <button
                  className={styles.example}
                  type="button"
                  key={label}
                  onClick={() => void sendMessage(message)}
                >
                  <span className={styles.exampleLabel}>{label}</span>
                  <span className={styles.exampleMessage}>{message}</span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <div className={styles.transcript} role="log" aria-label="대화 내용">
            {entries.map(({ id, kind, text }) => (
              <article key={id} className={styles.entry} data-kind={kind}>
                <div className={styles.entryLabel}>
                  {kind === "user" ? "나" : kind === "error" ? "오류" : "Gov Agent"}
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
        )}

        <div className={styles.composerArea}>
          <form className={styles.composer} onSubmit={handleSubmit}>
            <label htmlFor="chat-input" className={styles.visuallyHidden}>메시지</label>
            <textarea
              id="chat-input"
              ref={input}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleInputKey}
              placeholder={context?.pendingTaskId ? "추가 질문에 답해 주세요" : "메시지를 입력하세요"}
              aria-describedby="chat-keyboard-hint"
              rows={2}
            />
            <button type="submit" className={styles.submit} disabled={sending || !draft.trim()}>
              {sending ? "전송 중" : "전송"}
            </button>
          </form>
          <p id="chat-keyboard-hint" className={styles.keyboardHint}>
            Enter로 전송 <span aria-hidden="true">·</span> Shift+Enter로 줄바꿈
          </p>
        </div>
      </main>
    </div>
  );
}
