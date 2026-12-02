"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import type { ChatRequest, ChatResponse } from "../lib/chat-contract";
import styles from "./chat.module.css";

const examples = [
  { label: "에이전트 안내", message: "어떤 질문에 답할 수 있나요?" },
  { label: "민원 서류", message: "주민등록표 등본은 어떻게 발급받나요?" },
  { label: "공공 서비스", message: "정부24에서 어떤 서비스를 이용할 수 있나요?" },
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

const connectionError = {
  status: "error",
  code: "upstream_error",
  text: "채팅 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.",
} satisfies ChatResponse;

function isChatResponse(value: unknown): value is ChatResponse {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;

  const { status, code, text, contextId, taskId } = value as Record<string, unknown>;
  if (typeof text !== "string") return false;

  const hasTask = typeof contextId === "string" && typeof taskId === "string";
  if (status === "completed" || status === "input_required") return hasTask;
  if (status !== "error") return false;
  if (code === "task_failed") return hasTask;
  return (
    contextId === undefined && taskId === undefined &&
    (code === "invalid_request" || code === "server_error" || code === "upstream_error" || code === "timeout")
  );
}

async function requestChat(request: ChatRequest, signal: AbortSignal): Promise<ChatResponse> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  const body: unknown = await response.json();
  if (!isChatResponse(body) || (!response.ok && body.status !== "error")) return connectionError;
  return body;
}

export function Chat() {
  const [draft, setDraft] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [context, setContext] = useState<ChatContext>();
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const conversationEnd = useRef<HTMLDivElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const sequence = useRef(0);

  useEffect(() => {
    if (entries.length > 0) {
      conversationEnd.current?.scrollIntoView({ block: "end" });
    }
  }, [entries, sending]);

  useEffect(() => () => {
    const controller = activeRequest.current;
    activeRequest.current = null;
    controller?.abort();
  }, []);

  async function sendMessage(value: string) {
    const message = value.trim();
    if (!message || activeRequest.current !== null) return;

    const id = ++sequence.current;
    const controller = new AbortController();
    activeRequest.current = controller;
    const request: ChatRequest = context?.pendingTaskId
      ? { message, contextId: context.contextId, taskId: context.pendingTaskId }
      : { message, contextId: context?.contextId };

    setEntries((previous) => [...previous, { id, kind: "user", text: message }]);
    setDraft("");
    setSending(true);
    input.current?.focus();

    let response: ChatResponse;
    try {
      response = await requestChat(request, controller.signal);
    } catch {
      response = connectionError;
    }
    if (activeRequest.current !== controller) return;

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
    const controller = activeRequest.current;
    activeRequest.current = null;
    controller?.abort();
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
