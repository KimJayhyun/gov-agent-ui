export type Entry = {
  sources?: import("./sources").Source[];
  id: string;
  kind: "user" | "agent" | "error";
  text: string;
};

export type ChatContext = {
  contextId: string;
  pendingTaskId?: string;
};

export type DocumentRef = { artifactId: string; version: number };

export type DocumentVersion = DocumentRef & {
  text: string;
  source: "agent" | "user" | "restore";
  createdAt: number;
};

export type Conversation = {
  hasDocuments?: boolean;
  documents?: DocumentVersion[];
  id: string;
  agentId: string;
  entries: [Entry, ...Entry[]];
  updatedAt: number;
  context?: ChatContext;
};

export type AgentOption = { id: string; label: string; separateAfter?: boolean };

export function isAgentOption(value: unknown): value is AgentOption {
  if (!value || typeof value !== "object") return false;
  const { id, label, separateAfter } = value as Partial<AgentOption>;
  return typeof id === "string" && id.length > 0 && typeof label === "string" && label.length > 0 &&
    (separateAfter === undefined || typeof separateAfter === "boolean");
}

export function isHistoryId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const { id, kind, text } = value as Partial<Entry>;
  return isHistoryId(id) && typeof text === "string" &&
    (kind === "user" || kind === "agent" || kind === "error");
}

export function isConversation(value: unknown): value is Conversation {
  if (!value || typeof value !== "object") return false;
  const { id, agentId, entries, updatedAt, context, documents } = value as Partial<Conversation>;
  return isHistoryId(id) && typeof updatedAt === "number" &&
    typeof agentId === "string" && agentId.length > 0 &&
    Number.isSafeInteger(updatedAt) && updatedAt >= 0 &&
    Array.isArray(entries) && entries.length > 0 && entries.every(isEntry) &&
    entries[0].kind === "user" &&
    (documents === undefined || (Array.isArray(documents) && documents.every(doc =>
      doc && typeof doc.artifactId === "string" && typeof doc.text === "string" &&
      Number.isSafeInteger(doc.version) && doc.version > 0 && Number.isSafeInteger(doc.createdAt) &&
      ["agent", "user", "restore"].includes(doc.source)))) &&
    (context === undefined ||
      (typeof context?.contextId === "string" &&
        (context.pendingTaskId === undefined || typeof context.pendingTaskId === "string")));
}
