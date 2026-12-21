"use client";

import Image from "next/image";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { historyError, loadHistory, mergeHistory, sendHistoryMessage } from "../lib/browser-chat-history";
import type { AgentOption, Conversation, Entry } from "../lib/chat-history";
import styles from "./chat.module.css";

const compactLayout = "(max-width: 48rem)";

function subscribeToLayout(listener: () => void) {
  const query = window.matchMedia(compactLayout);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function isCompactLayout() {
  return window.matchMedia(compactLayout).matches;
}

function getServerLayout() {
  return false;
}

export function Chat({ appName, logoPath }: { appName: string; logoPath: string }) {
  const [editedDraft, setDraft] = useState<string>();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [history, setHistory] = useState<Conversation[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [defaultAgentId, setDefaultAgentId] = useState<string>();
  const [legacyAgentId, setLegacyAgentId] = useState<string>();
  const [preferredAgentId, setPreferredAgentId] = useState<string>();
  const [historyStatus, setHistoryStatus] = useState<"loading" | "ready" | "error">("loading");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pendingConversations, setPendingConversations] = useState<(Conversation & { error?: string })[]>([]);
  const selectedId = useRef<string | null>(null);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const compact = useSyncExternalStore(subscribeToLayout, isCompactLayout, getServerLayout);
  const sidebarOpen = compact ? mobileSidebarOpen : desktopSidebarOpen;
  const setSidebarOpen = compact ? setMobileSidebarOpen : setDesktopSidebarOpen;
  const activeConversation = history.find(({ id }) => id === activeId);
  const pending = pendingConversations.find(({ id }) => id === activeId);
  const agentLocked = Boolean(activeConversation || pending);
  const preferredAgent =
    agents.find(({ id }) => id === (preferredAgentId ?? defaultAgentId)) ??
    agents[0];
  const agentId = activeConversation?.agentId ?? pending?.agentId ??
    (agentLocked ? legacyAgentId : preferredAgent?.id);
  const activeAgent = agents.find(({ id }) => id === agentId);
  const agentLabel = activeAgent?.label ?? agentId;
  const pendingEntry = pending?.entries[0];
  const savedEntries = activeConversation?.entries;
  const failed = pending?.error !== undefined;
  const draft = editedDraft ?? (failed ? pendingEntry?.text : undefined) ?? "";
  const entries = pendingEntry && !failed && !savedEntries?.some(({ id }) => id === pendingEntry.id)
    ? [...(savedEntries ?? []), pendingEntry]
    : savedEntries;
  const entryCount = entries?.length ?? 0;
  const sending = pending !== undefined && !failed;
  const sidebarHistory = [
    ...pendingConversations.filter(({ id }) => !history.some((conversation) => conversation.id === id)),
    ...history,
  ];
  const input = useRef<HTMLTextAreaElement>(null);
  const conversationEnd = useRef<HTMLDivElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const requests = useRef(new Map<string, AbortController>());

  useEffect(() => {
    const controller = new AbortController();

    async function refreshHistory() {
      try {
        const { conversations, agents, defaultAgentId, legacyAgentId } = await loadHistory(controller.signal);
        if (controller.signal.aborted) return;
        setHistory((current) => mergeHistory(current, conversations));
        setAgents(agents);
        setDefaultAgentId(defaultAgentId);
        setLegacyAgentId(legacyAgentId);
        setHistoryStatus("ready");
      } catch {
        if (!controller.signal.aborted) {
          setHistoryStatus((status) => status === "ready" ? status : "error");
        }
      }
    }

    void refreshHistory();
    window.addEventListener("focus", refreshHistory);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refreshHistory);
    };
  }, [loadAttempt]);

  useEffect(() => {
    if (entryCount > 0) {
      conversationEnd.current?.scrollIntoView({ block: "end" });
    }
  }, [activeId, entryCount, sending]);

  useEffect(() => {
    const pending = requests.current;
    return () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, []);

  async function sendMessage(value: string) {
    const message = value.trim();
    const currentId = selectedId.current;
    if (!message || !activeAgent || historyStatus !== "ready" || (currentId && requests.current.has(currentId))) return;

    const turnId = failed && pendingEntry?.text === message ? pendingEntry.id : crypto.getRandomValues(new Uint32Array(4)).join("-");
    const id = currentId ?? turnId;
    const controller = new AbortController();
    requests.current.set(id, controller);
    const entry: Entry = { id: turnId, kind: "user", text: message };
    setPendingConversations((current) => [
      ...current.filter((item) => item.id !== id), { id, agentId: activeAgent.id, entries: [entry], updatedAt: Date.now() },
    ]);
    selectedId.current = id;
    setActiveId(id);
    if (draft.trim() === message) setDraft(undefined);
    input.current?.focus();

    try {
      const conversation = await sendHistoryMessage(id, turnId, message, activeAgent.id, controller.signal);
      if (requests.current.get(id) !== controller) return;
      setHistory((current) => mergeHistory(current, [conversation]));
      setPendingConversations((current) => current.filter((item) => item.id !== id));
    } catch (error) {
      if (requests.current.get(id) !== controller) return;
      const reason = error instanceof Error ? error.message : historyError;
      setPendingConversations((current) => current.map((item) =>
        item.id === id ? { ...item, error: reason } : item,
      ));
    } finally {
      if (requests.current.get(id) === controller) requests.current.delete(id);
    }
  }

  function openConversation(id: string | null) {
    if (id === null) setPreferredAgentId(undefined);
    if (selectedId.current !== id || id === null) {
      selectedId.current = id;
      setActiveId(id);
      setDraft(undefined);
    }
    if (compact && sidebarOpen) {
      closeSidebar();
    } else {
      input.current?.focus();
    }
  }

  function closeSidebar() {
    setSidebarOpen(false);
    sidebarToggle.current?.focus();
  }

  function handleSidebarKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && sidebarOpen) {
      event.preventDefault();
      closeSidebar();
    }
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
      <aside
        className={styles.sidebar}
        data-desktop-open={desktopSidebarOpen}
        onKeyDown={handleSidebarKey}
      >
        <div className={styles.sidebarBar}>
          <button
            ref={sidebarToggle}
            type="button"
            className={styles.sidebarToggle}
            aria-label="대화 목록"
            aria-expanded={sidebarOpen}
            aria-controls="chat-sidebar"
            title={sidebarOpen ? "대화 목록 닫기" : "대화 목록 열기"}
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <span className={styles.sidebarIcon} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.newChat}
            aria-label="새 대화"
            title="새 대화"
            onClick={() => openConversation(null)}
          >
            <span className={styles.plus} aria-hidden="true" />
            <span className={styles.newChatLabel}>새 대화</span>
          </button>
        </div>
        <div
          id="chat-sidebar"
          className={styles.sidebarContent}
          data-mobile-open={mobileSidebarOpen}
          hidden={!sidebarOpen}
        >
          <h2 className={styles.sidebarTitle}>대화 목록</h2>
          <nav className={styles.historyPanel} aria-label="저장된 대화">
            {sidebarHistory.length > 0 ? (
              <ul className={styles.historyList}>
                {sidebarHistory.map(({ id, entries }) => {
                  const title = entries[0].text.replace(/\s+/g, " ");
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className={styles.historyItem}
                        title={title}
                        aria-current={id === activeId ? "true" : undefined}
                        onClick={() => openConversation(id)}
                      >
                        {title}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles.emptyHistory}>
                {historyStatus === "ready"
                  ? "저장된 대화가 없습니다."
                  : "대화 목록을 불러오는 중입니다."}
              </p>
            )}
          </nav>
        </div>
      </aside>

      {compact && sidebarOpen && (
        <div
          className={styles.sidebarBackdrop}
          aria-hidden="true"
          onClick={closeSidebar}
        />
      )}

      <main
        className={styles.main}
        data-empty={!entries}
        aria-label="에이전트 채팅"
        inert={compact && sidebarOpen}
      >
        <div className={styles.chatNavigation}>
          <a
            className={styles.siteLink}
            href="https://www.hongseong.go.kr/kor/index.do"
            target="_blank"
            rel="noopener noreferrer"
          >
            홍성군청 홈페이지
          </a>
        </div>
        {entries && (
          <div className={styles.conversation}>
            <div
              className={styles.transcript}
              role="log"
              aria-label="대화 내용"
            >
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
                    {kind === "user"
                      ? "나"
                      : kind === "error"
                        ? "오류"
                        : (agentLabel ?? appName)}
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
        )}

        <div className={styles.composerArea}>
          {!entries && (
            <header className={styles.welcome}>
              <Image
                className={styles.welcomeLogo}
                src={logoPath}
                alt=""
                width={152}
                height={152}
                unoptimized
              />
              <h1>{appName}</h1>
            </header>
          )}
          {historyStatus === "error" && (
            <p role="alert" className={styles.historyNotice}>
              대화 목록을 불러오지 못했습니다.{" "}
              <button
                type="button"
                onClick={() => {
                  setHistoryStatus("loading");
                  setLoadAttempt((attempt) => attempt + 1);
                }}
              >
                다시 불러오기
              </button>
            </p>
          )}
          {failed && (
            <p role="alert" className={styles.historyNotice}>
              {pending.error}{" "}
              <button
                type="button"
                disabled={!activeAgent}
                onClick={() => void sendMessage(pending.entries[0].text)}
              >
                원문 다시 보내기
              </button>
            </p>
          )}
          {historyStatus === "ready" && !activeAgent && (
            <p role="status" className={styles.historyNotice}>
              사용 가능한 에이전트가 없습니다.
            </p>
          )}
          <form className={styles.composer} onSubmit={handleSubmit}>
            <label htmlFor="chat-input" className={styles.visuallyHidden}>
              메시지
            </label>
            <textarea
              id="chat-input"
              ref={input}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleInputKey}
              placeholder={
                activeConversation?.context?.pendingTaskId
                  ? "추가 질문에 답해 주세요"
                  : "질문을 입력하세요"
              }
              enterKeyHint="send"
              aria-describedby="chat-keyboard-hint"
              rows={2}
            />
            <div className={styles.composerActions}>
              {agentLocked && agentLabel ? (
                <span className={styles.conversationAgent} title={agentLabel}>
                  {agentLabel}
                </span>
              ) : (
                agents.length > 0 && (
                  <div className={styles.agentPicker}>
                    <select
                      className={styles.agentSelect}
                      aria-label="에이전트 선택"
                      value={agentId ?? ""}
                      onChange={(event) =>
                        setPreferredAgentId(event.target.value)
                      }
                    >
                      {agents.map(({ id, label, separateAfter }, index) => (
                        <Fragment key={id}>
                          <option value={id}>{label}</option>
                          {separateAfter && index < agents.length - 1 && <hr />}
                        </Fragment>
                      ))}
                    </select>
                  </div>
                )
              )}
              <button
                type="submit"
                className={styles.submit}
                aria-label={sending ? "전송 중" : "보내기"}
                disabled={
                  historyStatus !== "ready" ||
                  !activeAgent ||
                  sending ||
                  !draft.trim()
                }
              >
                <span className={styles.sendIcon} aria-hidden="true" />
              </button>
            </div>
          </form>
          <p id="chat-keyboard-hint" className={styles.visuallyHidden}>
            Enter로 전송하고 Shift + Enter로 줄을 바꿀 수 있습니다.
          </p>
        </div>
      </main>
    </div>
  );
}
