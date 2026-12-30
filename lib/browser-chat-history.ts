import { reactId, readEvents, type ChatUpdate } from "./chat-stream";
import { isAgentOption, isConversation, type Conversation, type DocumentRef } from "./chat-history";

const endpoint = "/api/conversations";
const legacyPrefix = "gov-agent:conversation:v1:";
export const historyError = "대화를 불러오거나 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.";

export type ChatSession = { key?: string; temporaryToken?: string };

function sessionHeaders(session?: ChatSession) {
  const headers = new Headers();
  if (session?.temporaryToken)
    headers.set("X-Temporary-Chat", session.temporaryToken);
  if (session?.key) headers.set("X-Chat-Session", session.key);
  return headers;
}

function resetSession(): never {
  // Discard drafts, document panels and pending streams together.
  window.location.reload();
  throw new Error(historyError);
}

async function requestHistory(
  signal: AbortSignal,
  body?: unknown,
  identity?: ChatSession,
  method = body === undefined ? "GET" : "POST",
): Promise<Record<string, unknown>> {
  const headers = sessionHeaders(identity);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(endpoint, {
    signal,
    headers,
    cache: "no-store",
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error(historyError);
  });
  if (response.status === 412 && !signal.aborted) resetSession();
  const result = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (
    !response.ok ||
    !result ||
    typeof result !== "object" ||
    Array.isArray(result)
  ) {
    throw new Error(
      typeof result?.error === "string" ? result.error : historyError,
    );
  }
  return result;
}

function readLegacyHistory() {
  const records: { key: string; value: string; conversation: Conversation }[] = [];
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(legacyPrefix)) continue;
      const value = storage.getItem(key);
      if (value === null) continue;

      try {
        const conversation: unknown = JSON.parse(value);
        if (isConversation(conversation) && conversation.id === key.slice(legacyPrefix.length)) {
          records.push({ key, value, conversation });
        }
      } catch {
        // Skip individual legacy records that cannot be read.
      }
    }
  } catch {
    // New conversations can still be stored by the server.
  }
  return records;
}

function asHistory(value: unknown): Conversation[] {
  if (Array.isArray(value) && value.every(isConversation)) return value;
  throw new Error(historyError);
}

export async function consentToHistory(signal: AbortSignal) {
  await requestHistory(signal, { operation: "consent", consent: true });
}

export async function revokeHistoryConsent(identity: ChatSession) {
  const result = await requestHistory(new AbortController().signal, {
    operation: "revokeConsent", consent: false,
  }, identity);
  if (result.revoked !== true) throw new Error(historyError);
  try {
    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index);
      if (key?.startsWith(legacyPrefix)) storage.removeItem(key);
    }
  } catch {
    window.alert("쿠키와 서버 기록을 삭제했습니다. 이전 브라우저 기록은 사이트 데이터 설정에서 삭제해 주세요.");
  }
}

export async function deleteConversations(identity: ChatSession, conversationIds: string[]) {
  const result = await requestHistory(new AbortController().signal, { conversationIds }, identity, "DELETE");
  if (typeof result.sessionKey !== "string") throw new Error(historyError);
  if (!identity.temporaryToken) {
    try {
      for (const id of conversationIds) window.localStorage.removeItem(legacyPrefix + id);
    } catch {
      // The server also disables legacy imports after deletion.
    }
  }
  return result.sessionKey;
}

export async function loadHistory(signal: AbortSignal, identity?: ChatSession) {
  const response = await requestHistory(signal, undefined, identity);
  const { agents, defaultAgentId, legacyAgentId, session } = response;
  if (
    !Array.isArray(agents) ||
    !agents.every(isAgentOption) ||
    (session !== "choice" &&
      session !== "remembered" &&
      session !== "temporary")
  ) {
    throw new Error(historyError);
  }
  signal.throwIfAborted();
  if (identity?.key && identity.key !== response.sessionKey) resetSession();
  if (session !== "choice" && typeof response.sessionKey !== "string")
    throw new Error(historyError);
  const key =
    typeof response.sessionKey === "string" ? response.sessionKey : undefined;
  const catalog = {
    key,
    agents,
    session,
    defaultAgentId:
      typeof defaultAgentId === "string" ? defaultAgentId : undefined,
    legacyAgentId:
      typeof legacyAgentId === "string" ? legacyAgentId : undefined,
  };
  const list = asHistory(response.conversations);
  const legacy = response.allowLegacyImport === true ? readLegacyHistory() : [];
  if (legacy.length === 0) return { conversations: list, ...catalog };

  const saved = asHistory(
    (
      await requestHistory(
        signal,
        {
          operation: "import",
          conversations: legacy.map(({ conversation }) => conversation),
        },
        { key },
      )
    ).conversations,
  );
  const byId = new Map(saved.map((item) => [item.id, item]));
  try {
    for (const { key, value, conversation } of legacy) {
      // A conflicting SQLite row may have been skipped during import.
      const copy = byId.get(conversation.id);
      if (
        !copy ||
        copy.updatedAt !== conversation.updatedAt ||
        (conversation.agentId !== undefined &&
          copy.agentId !== conversation.agentId) ||
        copy.context?.contextId !== conversation.context?.contextId ||
        copy.context?.pendingTaskId !== conversation.context?.pendingTaskId ||
        copy.entries.length !== conversation.entries.length ||
        !copy.entries.every(({ id, kind, text }, index) => {
          const original = conversation.entries[index];
          return (
            id === original.id &&
            kind === original.kind &&
            text === original.text
          );
        })
      )
        continue;
      if (window.localStorage.getItem(key) === value) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Importing the same conversation again does not replace the SQLite copy.
  }
  return { conversations: saved, ...catalog };
}

export async function loadDocuments(
  conversationId: string,
  signal: AbortSignal,
  identity?: ChatSession,
) {
  const { conversation } = await requestHistory(
    signal,
    { operation: "documents", conversationId },
    identity,
  );
  if (!isConversation(conversation)) throw new Error(historyError);
  return conversation;
}

export async function saveDocument(
  conversationId: string,
  document: DocumentRef,
  change: string | number,
  identity?: ChatSession,
) {
  const { conversation } = await requestHistory(
    new AbortController().signal,
    {
      operation: "saveDocument",
      conversationId,
      ...document,
      ...(typeof change === "number"
        ? { restoreVersion: change }
        : { text: change }),
    },
    identity,
  );
  if (isConversation(conversation)) return conversation;
  throw new Error(historyError);
}

export async function sendHistoryMessage(
  conversationId: string,
  turnId: string,
  message: string,
  agentId: string,
  signal: AbortSignal,
  onUpdate: (event: ChatUpdate) => void,
  document?: DocumentRef,
  identity?: ChatSession,
): Promise<Conversation> {
  const body = {
    operation: "send",
    conversationId,
    turnId,
    message,
    agentId,
    ...document,
  };
  if (agentId !== reactId) {
    const { conversation } = await requestHistory(signal, body, identity);
    if (isConversation(conversation)) return conversation;
    throw new Error(historyError);
  }
  const headers = sessionHeaders(identity);
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "text/event-stream");
  const response = await fetch(endpoint, {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(historyError);
  });
  if (response.status === 412 && !signal.aborted) resetSession();
  if (
    response.body &&
    response.headers.get("content-type")?.startsWith("text/event-stream")
  ) {
    for await (const event of readEvents(response.body)) {
      if (event.type === "done" && isConversation(event.conversation))
        return event.conversation;
      if (event.type === "error") throw new Error(event.error || historyError);
      if (event.type === "statusUpdate" || event.type === "artifactUpdate")
        onUpdate(event);
    }
  } else {
    // Replaying a completed turn and validation failures still return JSON.
    const result = await response.json().catch(() => null);
    if (response.ok && isConversation(result?.conversation))
      return result.conversation;
    if (typeof result?.error === "string") throw new Error(result.error);
  }
  throw new Error(historyError);
}

export function mergeHistory(current: Conversation[], incoming: Conversation[]) {
  const byId = new Map(current.map((conversation) => [conversation.id, conversation]));
  for (const conversation of incoming) {
    const existing = byId.get(conversation.id);
    if (!existing || existing.updatedAt < conversation.updatedAt ||
        (existing.updatedAt === conversation.updatedAt && (!existing.documents || conversation.documents))) {
      byId.set(conversation.id, conversation);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
