import { reactId, readEvents, type ChatUpdate } from "./chat-stream";
import { isAgentOption, isConversation, type Conversation, type DocumentRef } from "./chat-history";

const endpoint = "/api/conversations";
export const historyError = "대화를 불러오거나 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.";

export type ChatSession = { key?: string; ownerTag?: string; temporaryToken?: string };

function sessionHeaders(session?: ChatSession) {
  const headers = new Headers();
  if (session?.temporaryToken)
    headers.set("X-Temporary-Chat", session.temporaryToken);
  if (session?.key) headers.set("X-Chat-Session", session.key);
  return headers;
}

export const historyChanged = "chat-history-changed";

function handleConflict(signal: AbortSignal) {
  if (!signal.aborted) window.dispatchEvent(new Event(historyChanged));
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
  if (response.status === 412) handleConflict(signal);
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

function asHistory(value: unknown): Conversation[] {
  if (Array.isArray(value) && value.every(isConversation)) return value;
  throw new Error(historyError);
}

export async function consentToHistory(signal: AbortSignal) {
  await requestHistory(signal, { operation: "consent", consent: true });
}

export async function revokeHistoryConsent(identity: ChatSession) {
  try {
    const result = await requestHistory(AbortSignal.timeout(10_000), {
      operation: "revokeConsent", consent: false,
    }, identity);
    if (result.revoked === true) return "revoked";
  } catch {
    // Check the original session without retrying the destructive request.
  }
  const status = await requestHistory(AbortSignal.timeout(5_000), { operation: "checkConsent" }, identity);
  if (status.session === "choice") return "ended";
  if (status.session !== "remembered" || typeof status.ownerTag !== "string" || !identity.ownerTag)
    throw new Error(historyError);
  return status.ownerTag === identity.ownerTag ? "active" : "ended";
}

export async function deleteConversations(identity: ChatSession, conversationIds: string[], failedIds: string[]) {
  const result = await requestHistory(new AbortController().signal, { conversationIds, failedIds }, identity, "DELETE");
  if (typeof result.sessionKey !== "string") throw new Error(historyError);
  return result.sessionKey;
}

export async function loadHistory(signal: AbortSignal, identity?: ChatSession) {
  const response = await requestHistory(signal, undefined, identity);
  const { agents, session } = response;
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
  const ownerTag = typeof response.ownerTag === "string" ? response.ownerTag : undefined;
  if (session !== "choice" && typeof response.sessionKey !== "string")
    throw new Error(historyError);
  const key =
    typeof response.sessionKey === "string" ? response.sessionKey : undefined;
  return {
    conversations: asHistory(response.conversations),
    key,
    ownerTag,
    agents,
    session,
  };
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
    conversationId,
    turnId,
    message,
    agentId,
    ...document,
  };
  const headers = sessionHeaders(identity);
  headers.set("Content-Type", "application/json");
  headers.set("Accept", agentId === reactId ? "text/event-stream" : "application/json");
  const response = await fetch("/api/chat", {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error(historyError);
  });
  if (response.status === 412) handleConflict(signal);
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
