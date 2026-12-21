"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Sidebar } from "./chat/Sidebar";
import { MessageList } from "./chat/MessageList";
import { MessageInput } from "./chat/MessageInput";
import { AgentSelector } from "./chat/AgentSelector";
import { Welcome } from "./chat/Welcome";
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

  return (
    <div className={styles.shell}>
      <Sidebar
        sidebarHistory={sidebarHistory}
        activeId={activeId}
        historyReady={historyStatus === "ready"}
        desktopSidebarOpen={desktopSidebarOpen}
        mobileSidebarOpen={mobileSidebarOpen}
        sidebarOpen={sidebarOpen}
        compact={compact}
        sidebarToggle={sidebarToggle}
        onToggle={() => setSidebarOpen(!sidebarOpen)}
        onClose={closeSidebar}
        openConversation={openConversation}
      />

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
          <MessageList
            entries={entries}
            agentLabel={agentLabel ?? appName}
            sending={sending}
            conversationEnd={conversationEnd}
          />
        )}

        <div className={styles.composerArea}>
          {!entries && <Welcome appName={appName} logoPath={logoPath} />}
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
          <MessageInput
            input={input}
            draft={draft}
            sending={sending}
            canSend={historyStatus === "ready" && Boolean(activeAgent)}
            hasPendingTask={Boolean(activeConversation?.context?.pendingTaskId)}
            onChange={setDraft}
            onSend={sendMessage}
          >
            <AgentSelector
              agents={agents}
              agentId={agentId}
              agentLabel={agentLabel}
              agentLocked={agentLocked}
              onSelect={setPreferredAgentId}
            />
          </MessageInput>
        </div>
      </main>
    </div>
  );
}
