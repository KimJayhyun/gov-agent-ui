"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useSidebar } from "./chat/useSidebar";
import { Sidebar } from "./chat/Sidebar";
import { MessageList } from "./chat/MessageList";
import { MessageInput } from "./chat/MessageInput";
import { AgentSelector } from "./chat/AgentSelector";
import { Welcome } from "./chat/Welcome";
import { type ChatSession, consentToHistory, revokeHistoryConsent, deleteConversations, historyChanged, historyError, loadDocuments, loadHistory, mergeHistory, sendHistoryMessage, saveDocument } from "../lib/browser-chat-history";
import type { AgentOption, Conversation, DocumentRef, Entry } from "../lib/chat-history";
import { useDocuments } from "./use-documents";
import { DocumentPanel } from "./document-panel";
import styles from "./chat.module.css";

type ChatProps = { appName: string; logoPath: string };

export function Chat(props: ChatProps) {
  // Remount the whole session, including document editors, without navigating.
  const [generation, setGeneration] = useState(0);
  const resetSession = useCallback(() => setGeneration(current => current + 1), []);
  return <ChatScreen key={generation} {...props} resetSession={resetSession} />;
}

function ChatScreen({ appName, logoPath, resetSession }: ChatProps & { resetSession: () => void }) {
  // null is the shared draft for the new conversation screen in this tab.
  const [drafts, setDrafts] = useState(() => new Map<string | null, string>());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [history, setHistory] = useState<Conversation[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [preferredAgentId, setPreferredAgentId] = useState<string>();
  const [historyStatus, setHistoryStatus] = useState<"loading" | "choice" | "ready" | "error">("loading");
  const [identity, setIdentity] = useState<ChatSession>({});
  const [clearing, setClearing] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pendingConversations, setPendingConversations] = useState<(Conversation & { error?: string; reference?: DocumentRef; partial?: string; progress?: string })[]>([]);
  const [editing, setEditing] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [panelWidth, setPanelWidth] = useState(60);
  const selectedId = useRef<string | null>(null);
  const sidebar = useSidebar();
  const activeConversation = history.find(({ id }) => id === activeId);
  const { view, target, past, changeView, receiveDocument, finishDocuments, removePanels } = useDocuments(activeConversation, activeId);
  const visible = !!view?.open && (editing || !sidebar.compact || !view.chat);
  const reference = target && { artifactId: target.artifactId, version: target.version };
  const pending = pendingConversations.find(({ id }) => id === activeId);
  const agentLocked = Boolean(activeConversation || pending);
  const preferredAgent = agents.find(({ id }) => id === preferredAgentId) ?? agents[0];
  const agentId = activeConversation?.agentId ?? pending?.agentId ?? preferredAgent?.id;
  const activeAgent = agents.find(({ id }) => id === agentId);
  const agentLabel = activeAgent?.label ?? agentId;
  const pendingEntry = pending?.entries[0];
  const savedEntries = activeConversation?.entries;
  const failed = pending?.error !== undefined;
  const draft = drafts.get(activeId) ?? (failed ? pendingEntry?.text : undefined) ?? "";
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
  const historyRequest = useRef<AbortController | null>(null);
  const consentRequest = useRef<AbortController | null>(null);

  function clearDrafts(ids: Iterable<string | null>) {
    setDrafts(current => {
      const next = new Map(current);
      for (const id of ids) next.delete(id);
      return next;
    });
  }

  function discardConversations(deleted: Set<string>) {
    clearDrafts(deleted);
    for (const id of deleted) {
      requests.current.get(id)?.abort();
      requests.current.delete(id);
    }
    setHistory(items => items.filter(item => !deleted.has(item.id)));
    setPendingConversations(items => items.filter(item => !deleted.has(item.id)));
    removePanels(deleted);
    if (selectedId.current && deleted.has(selectedId.current)) {
      selectedId.current = null;
      setActiveId(null);
      setEditing(false);
      setPreferredAgentId(undefined);
    }
  }

  const reconcileDeleted = useEffectEvent((items: Conversation[]) => {
    const remaining = new Set(items.map(item => item.id));
    const deleted = new Set(history.map(item => item.id).filter(id => !remaining.has(id)));
    if (deleted.size) discardConversations(deleted);
  });

  const applyHistory = useCallback(({ conversations, agents, session, key, ownerTag }: Awaited<ReturnType<typeof loadHistory>>) => {
    if (session === "choice") {
      for (const request of requests.current.values()) request.abort();
      requests.current.clear();
      selectedId.current = null;
      setActiveId(null);
      setEditing(false);
      setPendingConversations([]);
      setHistory([]);
      setDrafts(new Map());
    } else {
      setHistory(current => mergeHistory(current, conversations));
    }
    setIdentity(previous => previous.key === key ? previous : { ...previous, key, ownerTag });
    setAgents(agents);
    setHistoryStatus(session === "choice" ? "choice" : "ready");
  }, []);

  const refreshOpenDocument = useEffectEvent(async (items: Conversation[], signal: AbortSignal, key?: string) => {
    const item = items.find(entry => entry.id === activeId);
    if (view?.open && item?.hasDocuments && activeConversation?.updatedAt !== item.updatedAt) {
      return mergeHistory(items, [await loadDocuments(item.id, signal, { ...identity, key })]);
    }
    return items;
  });

  async function showDocument() {
    if (!activeId) return;
    setLoadError(undefined);
    try {
      const loaded = await loadDocuments(activeId, new AbortController().signal, identity);
      if (selectedId.current !== activeId) return;
      setHistory(current => mergeHistory(current, [loaded]));
      changeView({ open: true, chat: false });
    } catch {
      setLoadError(activeId);
    }
  }

  useEffect(() => {
    async function refreshHistory() {
      if (consentRequest.current) return;
      historyRequest.current?.abort();
      const controller = new AbortController();
      historyRequest.current = controller;
      try {
        const result = await loadHistory(controller.signal, identity);
        if (controller.signal.aborted || consentRequest.current) return;
        if (identity.key && identity.key !== result.key &&
            (!identity.ownerTag || identity.ownerTag !== result.ownerTag)) {
          resetSession();
          return;
        }
        const conversations = await refreshOpenDocument(result.conversations, controller.signal, result.key);
        if (controller.signal.aborted || consentRequest.current) return;
        if (identity.key && identity.key !== result.key) reconcileDeleted(conversations);
        applyHistory({ ...result, conversations });
      } catch {
        if (!controller.signal.aborted && !consentRequest.current) {
          setHistoryStatus((status) => status === "ready" ? status : "error");
        }
      }
    }

    if (!identity.key || loadAttempt > 0) void refreshHistory();
    window.addEventListener(historyChanged, refreshHistory);
    window.addEventListener("focus", refreshHistory);
    return () => {
      historyRequest.current?.abort();
      window.removeEventListener(historyChanged, refreshHistory);
      window.removeEventListener("focus", refreshHistory);
    };
  }, [applyHistory, loadAttempt, identity, resetSession]);

  async function rememberHistory() {
    if (consentRequest.current) return;
    historyRequest.current?.abort();
    const controller = new AbortController();
    consentRequest.current = controller;
    setSavingConsent(true);
    setConsentError(undefined);
    const { signal } = controller;
    try {
      await consentToHistory(signal);
      const result = await loadHistory(signal);
      if (signal.aborted) return;
      if (result.session !== "remembered") {
        setConsentError("브라우저에 쿠키를 저장하지 못했습니다. 쿠키를 허용하거나 이번 방문만 이용해 주세요.");
        return;
      }
      applyHistory(result);
    } catch {
      if (!signal.aborted) setConsentError("저장 동의를 처리하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      consentRequest.current = null;
      if (!signal.aborted) setSavingConsent(false);
    }
  }

  function startTemporaryChat() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    setConsentError(undefined);
    setHistoryStatus("loading");
    setIdentity({ temporaryToken: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("") });
  }

  useEffect(() => {
    const pending = requests.current;
    return () => {
      consentRequest.current?.abort();
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, []);

  const remembered = Boolean(identity.key && !identity.temporaryToken);
  const consentChannel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (!remembered || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("gov-agent-history-consent");
    consentChannel.current = channel;
    channel.onmessage = event => {
      if (event.data?.type === "revoked" && event.data.ownerTag === identity.ownerTag) resetSession();
    };
    return () => {
      consentChannel.current = null;
      channel.close();
    };
  }, [remembered, identity.ownerTag, resetSession]);

  async function revokeConsent() {
    if (clearing || !remembered || !window.confirm(
      "쿠키 저장 동의를 철회할까요?\n\n이 브라우저의 대화 쿠키와 연결된 모든 대화 및 문서 버전이 삭제됩니다. 작성 중인 내용도 사라지며 복구할 수 없습니다.",
    )) return;
    setClearing(true);
    historyRequest.current?.abort();
    try {
      const result = await revokeHistoryConsent(identity);
      if (result === "active") {
        setClearing(false);
        window.alert("저장 동의가 아직 유지되고 있습니다. 다시 철회해 주세요.");
        return;
      }
      for (const controller of requests.current.values()) controller.abort();
      consentChannel.current?.postMessage({ type: "revoked", ownerTag: identity.ownerTag });
      resetSession();
    } catch {
      setClearing(false);
      window.alert("동의 철회 결과를 확인하지 못했습니다. 새로고침 후 다시 확인해 주세요.");
    }
  }

  async function removeConversations(ids: string[]) {
    const title = sidebarHistory.find(item => item.id === ids[0])?.entries[0].text.slice(0, 60);
    const label = ids.length === 1 ? `‘${title}’ 대화` : `선택한 대화 ${ids.length}개`;
    if (clearing || !identity.key || !window.confirm(
      `${label}를 삭제할까요? 해당 대화와 문서 버전은 복구할 수 없습니다.`,
    )) return false;
    setClearing(true);
    historyRequest.current?.abort();
    try {
      const saved = new Set(history.map(item => item.id));
      const failedIds = pendingConversations
        .filter(item => item.error !== undefined && !saved.has(item.id) && ids.includes(item.id))
        .map(item => item.id);
      const key = await deleteConversations(identity, ids, failedIds);
      historyRequest.current?.abort();
      setIdentity({ ...identity, key });
      discardConversations(new Set(ids));
      return true;
    } catch {
      window.alert("삭제 결과를 확인하지 못했습니다. 대화 목록을 새로고침해 주세요.");
      return false;
    } finally {
      setClearing(false);
    }
  }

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
    if (draft.trim() === message) clearDrafts([currentId]);
    input.current?.focus();

    try {
      const conversation = await sendHistoryMessage(id, turnId, message, activeAgent.id, controller.signal, (event) => {
        if (requests.current.get(id) !== controller) return;
        if (event.type === "artifactUpdate") receiveDocument(id, event);
        const delta = event.type === "statusUpdate" ? event.text : "";
        const progress = event.type === "statusUpdate" ? event.label
          : event.lastChunk ? "답변을 마무리하는 중…" : "문서 수신 중…";
        const replace = event.type === "statusUpdate" && event.replace;
        if (!delta && !progress && !replace) return;
        setPendingConversations((current) => current.map((item) =>
          item.id === id ? { ...item, partial: replace ? delta : (item.partial ?? "") + delta, progress } : item,
        ));
      }, reference, identity);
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
      selectedId.current = id;
      setActiveId(id);
    }
    if (id === null) setPreferredAgentId(undefined);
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
        preserveChat={Boolean(drafts.size || editing || pendingConversations.length || activeId)}
        sidebarHistory={sidebarHistory}
        activeId={activeId}
        historyStatus={historyStatus}
        clearing={clearing}
        onDelete={removeConversations}
        onRevoke={remembered ? revokeConsent : undefined}
        sidebar={sidebar}
        openConversation={openConversation}
      />

      <main
        className={styles.main}
        data-empty={!entries}
        aria-label="에이전트 채팅"
        inert={clearing || sidebar.isOverlayOpen || (sidebar.compact && visible)}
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
          {historyStatus === "choice" && (
            <section className={styles.cookieChoice} aria-label="대화 기록 저장">
              <p>이 브라우저에서 대화 기록을 다시 볼 수 있도록 쿠키를 저장할까요? 접속하거나 대화를 이용할 때마다 쿠키 유효기간이 1년으로 갱신됩니다.</p>
              <p>이번 방문만 이용하면 새로고침하거나 페이지를 닫은 뒤에는 대화 목록을 다시 열 수 없습니다. 임시 대화는 마지막 활동 24시간 후 만료되며, 매일 새벽 3시(한국 시간)에 만료된 대화와 문서를 삭제합니다.</p>
              <div>
                <button type="button" disabled={savingConsent} onClick={() => void rememberHistory()}>동의하고 저장</button>
                <button type="button" disabled={savingConsent} onClick={startTemporaryChat}>이번 방문만 이용</button>
              </div>
              {savingConsent && <p role="status">쿠키를 확인하는 중입니다.</p>}
              {consentError && <p role="alert" className={styles.historyNotice}>{consentError}</p>}
            </section>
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
          {historyStatus !== "choice" && <MessageInput
            input={input}
            draft={draft}
            sending={sending}
            canSend={!editing && !past && historyStatus === "ready" && Boolean(activeAgent)}
            hasPendingTask={Boolean(activeConversation?.context?.pendingTaskId)}
            onChange={text => setDrafts(current => new Map(current).set(activeId, text))}
            onSend={sendMessage}
          >
            <AgentSelector
              agents={agents}
              agentId={agentId}
              agentLabel={agentLabel}
              agentLocked={agentLocked}
              onSelect={setPreferredAgentId}
            />
          </MessageInput>}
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
            const saved = await saveDocument(activeId, { artifactId: doc.artifactId, version: doc.version }, change, identity);
            if (selectedId.current !== activeId) return;
            setHistory(current => mergeHistory(current, [saved]));
          }}
        />
      )}
    </div>
  );
}
