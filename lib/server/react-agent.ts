import "server-only";

import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { ReadableStream as NodeStream } from "node:stream/web";
import type { ChatRequest, ChatResponse } from "../chat-contract";
import { getClovaAgents } from "./clova-agent";

export const reactId = "agent-work:react";

export async function getAgents() {
  const agents = await getClovaAgents();
  if (process.env.REACT_AGENT_ENABLED !== "true") return agents;
  return [{
    id: reactId,
    separateAfter: true,
    label: process.env.REACT_AGENT_NAME?.trim() || "CLABI Agent",
  }, ...agents.filter(({ id }) => id !== reactId)];
}

function metadata() {
  const index = process.env.REACT_AGENT_INDEX?.trim();
  const assignments = process.env.REACT_AGENT_ASMT_IDS?.split(",").map((id) => id.trim()).filter(Boolean);
  const workspace = index && assignments?.length ? { index_name: index, asmt_id: assignments } : undefined;
  return {
    tenant: process.env.REACT_AGENT_TENANT?.trim() || "local",
    model_id: process.env.REACT_AGENT_MODEL_ID?.trim() || undefined,
    search: workspace ? ["law", "task"] : ["law"],
    ...workspace,
  };
}

export async function sendReactMessage(
  request: ChatRequest, signal: AbortSignal, timeoutMs: number, onDelta?: (text: string) => void,
): Promise<ChatResponse> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const id = randomUUID();
  try {
    const response = await fetch(process.env.REACT_AGENT_URL?.trim() || "http://127.0.0.1:8180/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, timeout]),
      body: JSON.stringify({
        jsonrpc: "2.0", id, method: "message/stream",
        params: { message: {
          kind: "message", role: "user", messageId: randomUUID(), contextId: request.contextId,
          parts: [{ kind: "text", text: request.message }], metadata: metadata(),
        } },
      }),
    });
    if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) {
      await response.body?.cancel();
      throw new Error("Invalid agent stream");
    }

    // agent-work emits one JSON-RPC object per SSE data line, followed by an empty completion.
    const stream = Readable.fromWeb(response.body as NodeStream<Uint8Array>);
    let text = "";
    let searchFailed = false;
    try {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5));
        if (event.id !== id || event.error || !event.result) throw new Error("Invalid agent event");
        const { kind, status, metadata, contextId, taskId } = event.result;
        if (kind !== "status-update") continue;
        if (metadata?.msgType === "9999" || status.state === "failed") throw new Error("Agent failed");
        if (metadata?.progress?.label?.includes("조회에 실패")) searchFailed = true;
        if (status.message?.role === "agent") {
          for (const part of status.message.parts) {
            if (part.kind === "text" && typeof part.text === "string" && part.text && !searchFailed) {
              text += part.text;
              onDelta?.(part.text);
            }
          }
        }
        if (status.state === "completed" && typeof contextId === "string" && contextId &&
            typeof taskId === "string" && taskId && (searchFailed || text.trim())) {
          if (searchFailed) return {
            status: "error", code: "task_failed", contextId, taskId,
            text: "검색 서비스에서 자료를 조회하지 못했습니다. 검색 서버 연결을 확인해 주세요.",
          };
          return { status: "completed", contextId, taskId, text: text.trim() };
        }
      }
      throw new Error("Incomplete agent stream");
    } finally {
      stream.destroy();
    }
  } catch {
    return timeout.aborted
      ? { status: "error", code: "timeout", text: "ReAct 응답 시간이 초과되었습니다." }
      : { status: "error", code: "upstream_error", text: "ReAct 응답을 받지 못했습니다. agent-work 서버를 확인해 주세요." };
  }
}
