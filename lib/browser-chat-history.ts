import { reactId, readEvents, type ChatUpdate } from "./chat-stream";
import { isAgentOption, isConversation, type Conversation, type DocumentRef } from "./chat-history";

const endpoint = "/api/conversations";
const legacyPrefix = "gov-agent:conversation:v1:";
export const historyError = "대화를 불러오거나 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.";

async function requestHistory(signal: AbortSignal, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(endpoint, body === undefined ? { signal, cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch(() => { throw new Error(historyError); });
  const result = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error(typeof result?.error === "string" ? result.error : historyError);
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

export async function loadHistory(signal: AbortSignal) {
  const response = await requestHistory(signal);
  const { agents, defaultAgentId, legacyAgentId } = response;
  if (!Array.isArray(agents) || !agents.every(isAgentOption)) throw new Error(historyError);
  const catalog = {
    agents,
    defaultAgentId: typeof defaultAgentId === "string" ? defaultAgentId : undefined,
    legacyAgentId: typeof legacyAgentId === "string" ? legacyAgentId : undefined,
  };
  const list = asHistory(response.conversations);
  const legacy = response.allowLegacyImport === true ? readLegacyHistory() : [];
  if (legacy.length === 0) return { conversations: list, ...catalog };

  const saved = asHistory((await requestHistory(signal, {
    operation: "import", conversations: legacy.map(({ conversation }) => conversation),
  })).conversations);
  const byId = new Map(saved.map((item) => [item.id, item]));
  try {
    for (const { key, value, conversation } of legacy) {
      // A conflicting SQLite row may have been skipped during import.
      const copy = byId.get(conversation.id);
      if (!copy || copy.updatedAt !== conversation.updatedAt ||
          (conversation.agentId !== undefined && copy.agentId !== conversation.agentId) ||
          copy.context?.contextId !== conversation.context?.contextId ||
          copy.context?.pendingTaskId !== conversation.context?.pendingTaskId ||
          copy.entries.length !== conversation.entries.length ||
          !copy.entries.every(({ id, kind, text }, index) => {
            const original = conversation.entries[index];
            return id === original.id && kind === original.kind && text === original.text;
          })) continue;
      if (window.localStorage.getItem(key) === value) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Importing the same conversation again does not replace the SQLite copy.
  }
  return { conversations: saved, ...catalog };
}

export async function loadDocuments(conversationId: string, signal: AbortSignal) {
  const { conversation } = await requestHistory(signal, { operation: "documents", conversationId });
  if (!isConversation(conversation)) throw new Error(historyError);
  return conversation;
}

export async function saveDocument(conversationId: string, document: DocumentRef, change: string | number) {
  const { conversation } = await requestHistory(new AbortController().signal, {
    operation: "saveDocument", conversationId, ...document,
    ...(typeof change === "number" ? { restoreVersion: change } : { text: change }),
  });
  if (isConversation(conversation)) return conversation;
  throw new Error(historyError);
}

export async function sendHistoryMessage(
  conversationId: string, turnId: string, message: string, agentId: string, signal: AbortSignal,
  onUpdate: (event: ChatUpdate) => void, document?: DocumentRef,
): Promise<Conversation> {
  const body = { operation: "send", conversationId, turnId, message, agentId, ...document };
  if (agentId !== reactId) {
    const { conversation } = await requestHistory(signal, body);
    if (isConversation(conversation)) return conversation;
    throw new Error(historyError);
  }
  const response = await fetch(endpoint, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
  }).catch(() => { throw new Error(historyError); });
  if (response.body && response.headers.get("content-type")?.startsWith("text/event-stream")) {
    for await (const event of readEvents(response.body)) {
      if (event.type === "done" && isConversation(event.conversation)) return event.conversation;
      if (event.type === "error") throw new Error(event.error || historyError);
      if (event.type === "statusUpdate" || event.type === "artifactUpdate") onUpdate(event);
    }
  } else {
    // Replaying a completed turn and validation failures still return JSON.
    const result = await response.json().catch(() => null);
    if (response.ok && isConversation(result?.conversation)) return result.conversation;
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
