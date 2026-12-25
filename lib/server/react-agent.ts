import "server-only";

import { clabiMessageParts, type CurrentDocument } from "../current-document";
import { randomUUID } from "node:crypto";
import { reactId, readEvents, type ChatUpdate } from "../chat-stream";
import type { ChatRequest, ChatResponse } from "../chat-contract";
import { readReactReply } from "../react-response";
import { getClovaAgents } from "./clova-agent";

export async function getAgents() {
  const agents = (await getClovaAgents()).filter(({ id }) => id !== reactId);
  if (process.env.REACT_AGENT_ENABLED !== "true") return agents;
  return [{
    id: reactId,
    separateAfter: true,
    label: process.env.REACT_AGENT_NAME?.trim() || "CLABI Agent",
  }, ...agents];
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
  request: ChatRequest, signal: AbortSignal, timeoutMs: number, emit?: (event: ChatUpdate) => void,
  current?: CurrentDocument, documentIds: string[] = [],
): Promise<ChatResponse> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const id = randomUUID();
  try {
    const response = await fetch(process.env.REACT_AGENT_URL?.trim() || "http://127.0.0.1:8180/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream, application/json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, timeout]),
      body: JSON.stringify({
        jsonrpc: "2.0", id, method: "message/stream",
        params: { message: {
          kind: "message", role: "user", messageId: randomUUID(), contextId: request.contextId,
          parts: clabiMessageParts(request.message, current), metadata: metadata(),
        } },
      }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Invalid agent response");
    }
    const events = response.headers.get("content-type")?.startsWith("text/event-stream")
      ? readEvents(response.body)
      : [await response.json()];
    return await readReactReply(events, id, emit, current?.artifactId, documentIds);
  } catch {
    return timeout.aborted
      ? { status: "error", code: "timeout", text: "ReAct 응답 시간이 초과되었습니다." }
      : { status: "error", code: "upstream_error", text: "ReAct 응답을 받지 못했습니다. agent-work 서버를 확인해 주세요." };
  }
}
