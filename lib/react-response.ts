import type { ChatResponse } from "./chat-contract";
import type { ChatUpdate } from "./chat-stream";

export function applyArtifact(documents: Map<string, string>, update: Extract<ChatUpdate, { type: "artifactUpdate" }>) {
  const previous = update.append ? documents.get(update.artifactId) ?? "" : "";
  documents.set(update.artifactId, previous + update.text);
}

type Part = { text?: unknown };
type Artifact = { artifactId: string; parts: Part[]; metadata?: { document_action?: string; status?: string } };
type AgentEvent = {
  kind: string;
  id?: string;
  contextId?: string;
  taskId?: string;
  status?: { state: string; message?: { role: string; parts: Part[] } };
  metadata?: { msgType?: string; progress?: { label?: string } };
  artifact?: Artifact;
  artifacts?: Artifact[];
  append?: boolean;
  lastChunk?: boolean;
};
type Envelope = { id: string; error?: unknown; result?: AgentEvent | { task: AgentEvent } };

function textParts(parts: Part[]) {
  return parts.map(part => typeof part.text === "string" ? part.text : "").join("");
}

export async function readReactReply(
  events: AsyncIterable<Envelope> | Iterable<Envelope>, id: string, emit?: (event: ChatUpdate) => void,
  target?: string, existingIds: string[] = [],
): Promise<ChatResponse> {
  const documents = new Map<string, string>();
  const resolved = new Map<string, string>();
  let text = "";
  let searchFailed = false;

  function receive(artifact: Artifact | undefined, append: boolean, lastChunk: boolean) {
    if (typeof artifact?.artifactId !== "string" || !artifact.artifactId || artifact.artifactId.includes("\0") || !Array.isArray(artifact.parts)) throw new Error("Invalid artifact");
    const action = artifact.metadata?.document_action;
    if (artifact.metadata?.status?.toLowerCase() === "failed") throw new Error("Document failed");
    const key = artifact.artifactId;
    let artifactId = resolved.get(key);
    if (!artifactId) {
      if (action === "revise" && !target) throw new Error("No current document");
      artifactId = action === "revise" && target ? target : key;
      if (action === "create" && existingIds.includes(key)) artifactId = crypto.randomUUID();
      if (documents.has(artifactId)) throw new Error("Ambiguous document target");
      resolved.set(key, artifactId);
    }
    const update: ChatUpdate = {
      type: "artifactUpdate", artifactId, text: textParts(artifact.parts), append, lastChunk,
    };
    applyArtifact(documents, update);
    if (lastChunk && /^\[EDIT\]\s/.test(documents.get(artifactId)?.trimStart() ?? "")) {
      throw new Error("Invalid document result");
    }
    emit?.(update);
  }

  for await (const event of events) {
    if (event.id !== id || event.error || !event.result) throw new Error("Invalid agent event");
    const result = "task" in event.result ? event.result.task : event.result;
    const { kind, status, metadata, contextId } = result;
    if (kind === "artifact-update") {
      receive(result.artifact, result.append === true, result.lastChunk === true);
      continue;
    }
    const task = kind === "task" || "task" in event.result;
    if (!task && kind !== "status-update") continue;
    if (!status || metadata?.msgType === "9999" || ["failed", "canceled", "rejected"].includes(status.state)) {
      throw new Error("Agent failed");
    }
    if (task && status.state !== "completed") continue;
    // A completed Task carries snapshots, even after incremental updates.
    if (task) {
      for (const artifact of result.artifacts ?? []) receive(artifact, false, true);
    }
    const label = metadata?.progress?.label;
    if (label?.includes("조회에 실패")) searchFailed = true;
    const delta = !searchFailed && status.message?.role === "agent" ? textParts(status.message.parts) : "";
    if (task && delta) text = delta;
    else text += delta;
    emit?.({ type: "statusUpdate", state: status.state, text: delta, label });
    if (status.state !== "completed") continue;

    const taskId = task ? result.id : result.taskId;
    if (!contextId || !taskId) throw new Error("Missing task identity");
    if (searchFailed) return {
      status: "error", code: "task_failed", contextId, taskId,
      text: "검색 서비스에서 자료를 조회하지 못했습니다. 검색 서버 연결을 확인해 주세요.",
    };
    const markdown = [...documents.values()].join("\n\n").trim();
    const reply = text.trim() || markdown;
    if ([...documents.values()].some(body => !body.trim() || /^\[EDIT\]\s/.test(body.trimStart()))) {
      throw new Error("Invalid document result");
    }
    if (!reply) throw new Error("Empty agent response");
    // Store the acknowledgement with this turn so older replies never expose raw Markdown.
    return {
      status: "completed", contextId, taskId,
      text: reply === markdown ? "문서를 작성했습니다." : reply,
      ...(documents.size ? { documents } : {}),
    };
  }
  throw new Error("Incomplete agent stream");
}
