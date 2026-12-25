"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useSidebar } from "./chat/useSidebar";
import { Sidebar } from "./chat/Sidebar";
import { MessageList } from "./chat/MessageList";
import { MessageInput } from "./chat/MessageInput";
import { AgentSelector } from "./chat/AgentSelector";
import { Welcome } from "./chat/Welcome";
import { historyError, loadDocuments, loadHistory, mergeHistory, sendHistoryMessage, saveDocument } from "../lib/browser-chat-history";
import type { AgentOption, Conversation, DocumentRef, Entry } from "../lib/chat-history";
import { useDocuments } from "./use-documents";
import { DocumentPanel } from "./document-panel";
import styles from "./chat.module.css";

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
  const [pendingConversations, setPendingConversations] = useState<(Conversation & { error?: string; reference?: DocumentRef; partial?: string; progress?: string })[]>([]);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [panelWidth, setPanelWidth] = useState(60);
  const selectedId = useRef<string | null>(null);
  const sidebar = useSidebar();
  const activeConversation = history.find(({ id }) => id === activeId);
  const { view, target, past, changeView, receiveDocument, finishDocuments } = useDocuments(activeConversation, activeId);
  const visible = !!view?.open && (editing || !sidebar.compact || !view.chat);
  const reference = target && { artifactId: target.artifactId, version: target.version };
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
  const baseEntries = pendingEntry && !failed && !savedEntries?.some(({ id }) => id === pendingEntry.id)
    ? [...(savedEntries ?? []), pendingEntry]
    : savedEntries;
  const partial = failed ? undefined : pending?.partial;
  const replyId = `${pendingEntry?.id}-reply`;
  const entries: Entry[] | undefined = partial && baseEntries && !baseEntries.some(({ id }) => id === replyId)
    ? [...baseEntries, { id: replyId, kind: "agent", text: partial }]
    : baseEntries;
  const sending = pending !== undefined && !failed;
  const sidebarHistory = [
    ...pendingConversations.filter(({ id }) => !history.some((conversation) => conversation.id === id)),
    ...history,
  ];
  const input = useRef<HTMLTextAreaElement>(null);
  const requests = useRef(new Map<string, AbortController>());

  const refreshOpenDocument = useEffectEvent(async (items: Conversation[], signal: AbortSignal) => {
    const item = items.find(entry => entry.id === activeId);
    if (view?.open && item?.hasDocuments && activeConversation?.updatedAt !== item.updatedAt) {
      return mergeHistory(items, [await loadDocuments(item.id, signal)]);
    }
    return items;
  });

  async function showDocument() {
    if (!activeId) return;
    setLoadError(undefined);
    try {
      const loaded = await loadDocuments(activeId, new AbortController().signal);
      if (selectedId.current !== activeId) return;
      setHistory(current => mergeHistory(current, [loaded]));
      changeView({ open: true, chat: false });
    } catch {
      setLoadError(activeId);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    async function refreshHistory() {
      try {
        const { conversations, agents, defaultAgentId, legacyAgentId } = await loadHistory(controller.signal);
        if (controller.signal.aborted) return;
        const refreshed = await refreshOpenDocument(conversations, controller.signal);
        if (controller.signal.aborted) return;
        setHistory((current) => mergeHistory(current, refreshed));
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
    const pending = requests.current;
    return () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, []);

  async function sendMessage(value: string) {
    const message = value.trim();
    const currentId = selectedId.current;
    if (editing || past || !message || !activeAgent || historyStatus !== "ready" || (currentId && requests.current.has(currentId))) return;

    const retry = failed && pendingEntry?.text === message && pending?.reference?.artifactId === reference?.artifactId &&
      pending?.reference?.version === reference?.version;
    const turnId = retry ? pendingEntry.id : crypto.getRandomValues(new Uint32Array(4)).join("-");
    const id = currentId ?? turnId;
    const controller = new AbortController();
    requests.current.set(id, controller);
    const entry: Entry = { id: turnId, kind: "user", text: message };
    setPendingConversations((current) => [
      ...current.filter((item) => item.id !== id), { id, agentId: activeAgent.id, reference, entries: [entry], updatedAt: Date.now() },
    ]);
    selectedId.current = id;
    setActiveId(id);
    if (draft.trim() === message) setDraft(undefined);
    input.current?.focus();

    try {
      const conversation = await sendHistoryMessage(id, turnId, message, activeAgent.id, controller.signal, (event) => {
        if (requests.current.get(id) !== controller) return;
        if (event.type === "artifactUpdate") receiveDocument(id, event);
        const delta = event.type === "statusUpdate" ? event.text : "";
        const progress = event.type === "statusUpdate" ? event.label
          : event.lastChunk ? "답변을 마무리하는 중…" : "문서 수신 중…";
        if (!delta && !progress) return;
        setPendingConversations((current) => current.map((item) =>
          item.id === id ? { ...item, partial: (item.partial ?? "") + delta, progress } : item,
        ));
      }, reference);
      if (requests.current.get(id) !== controller) return;
      const reply = conversation.entries.find(item => item.id === `${turnId}-reply`);
      finishDocuments(id, reply?.kind === "agent");
      setHistory((current) => mergeHistory(current, [conversation]));
      setPendingConversations((current) => current.filter((item) => item.id !== id));
    } catch (error) {
      if (requests.current.get(id) !== controller) return;
      finishDocuments(id, false);
      const reason = error instanceof Error ? error.message : historyError;
      setPendingConversations((current) => current.map((item) =>
        item.id === id ? { ...item, error: reason } : item,
      ));
    } finally {
      if (requests.current.get(id) === controller) requests.current.delete(id);
    }
  }

  function openConversation(id: string | null) {
    if (id !== selectedId.current) {
      if (editing && !window.confirm("저장하지 않은 편집 내용을 버리고 이동할까요?")) return;
      setEditing(false);
    }
    if (id === null) setPreferredAgentId(undefined);
    if (selectedId.current !== id || id === null) {
      selectedId.current = id;
      setActiveId(id);
      setDraft(undefined);
    }
    if (sidebar.isOverlayOpen) {
      sidebar.close();
    } else {
      input.current?.focus();
    }
  }

  return (
    <div className={styles.shell} data-document={visible}
      style={{ "--chat-fr": `${100 - panelWidth}fr`, "--doc-fr": `${panelWidth}fr` } as React.CSSProperties}>
      <Sidebar
        sidebarHistory={sidebarHistory}
        activeId={activeId}
        historyStatus={historyStatus}
        sidebar={sidebar}
        openConversation={openConversation}
      />

      <main
        className={styles.main}
        data-empty={!entries}
        aria-label="에이전트 채팅"
        inert={sidebar.isOverlayOpen || (sidebar.compact && visible)}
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
          {(view || activeConversation?.hasDocuments) && !visible && (
            <button type="button" className={styles.showDocument} onClick={() => view?.open || view?.streaming ? changeView({ open: true, chat: false }) : void showDocument()}>
              문서 보기
            </button>
          )}
        </div>
        {entries && (
          <MessageList
            entries={entries}
            agentLabel={agentLabel ?? appName}
            sending={sending}
            partial={partial}
            progress={pending?.progress}
            activeId={activeId}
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
                disabled={!activeAgent || editing || past}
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
          {loadError === activeId && <p role="alert">문서를 불러오지 못했습니다. 다시 열어 주세요.</p>}
          {past && <p className={styles.historyNotice}>이전 버전입니다. 복원하거나 최신 버전을 선택한 뒤 전송하세요.</p>}
          {target && (
            <div className={styles.editTarget}>
              <span>현재 문서 · {target.text.match(/^# +(.+)$/m)?.[1] ?? "문서"} · v{target.version}</span>
              <button disabled={editing || sending} onClick={() => changeView({ open: false })}>문서 닫기</button>
            </div>
          )}
          <MessageInput
            input={input}
            draft={draft}
            sending={sending}
            canSend={!editing && !past && historyStatus === "ready" && Boolean(activeAgent)}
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
      {view && visible && activeId && (
        <DocumentPanel key={JSON.stringify([activeId, view.streaming])} view={view} onChange={changeView} busy={sending}
          width={panelWidth} resize={setPanelWidth} onEditing={value => { if (selectedId.current === activeId) setEditing(value); }}
          onChat={() => {
            changeView({ chat: true });
            requestAnimationFrame(() => input.current?.focus());
          }}
          onSave={async (doc, change) => {
            const saved = await saveDocument(activeId, { artifactId: doc.artifactId, version: doc.version }, change);
            setHistory(current => mergeHistory(current, [saved]));
          }}
        />
      )}
    </div>
  );
}
