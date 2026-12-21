import "server-only";

import { randomUUID } from "node:crypto";
import type { ChatRequest, ChatResponse } from "../chat-contract";
import type { AgentOption } from "../chat-history";

// The CLOVA v2 guide gives its gateway 540 seconds and recommends a 570-second client timeout.
export const CLOVA_TIMEOUT_MS = 570_000;

const upstreamError = {
  status: "error",
  code: "upstream_error",
  text: "에이전트에 연결하지 못했거나 응답이 올바르지 않습니다.",
} satisfies ChatResponse;

const timeoutError = {
  status: "error",
  code: "timeout",
  text: "에이전트 응답을 기다리는 시간이 초과되었습니다.",
} satisfies ChatResponse;

export function getDefaultClovaAgentId() {
  const id = process.env.CLOVA_AGENT_SLUG?.trim();
  return id && ![".", ".."].includes(id) ? id : undefined;
}

function getConfiguredClovaAgents(): AgentOption[] {
  const defaultId = getDefaultClovaAgentId();
  const agents = new Map<string, string>();
  if (defaultId) agents.set(defaultId, "Gov Agent");
  const configured = process.env.CLOVA_AGENTS?.trim();
  if (configured) {
    const value: unknown = JSON.parse(configured);
    if (!Array.isArray(value)) throw new Error("CLOVA_AGENTS must be a JSON array.");
    for (const item of value) {
      const agent = readObject(item);
      const slug = typeof agent?.slug === "string" ? agent.slug.trim() : "";
      const label = typeof agent?.label === "string" ? agent.label.trim() : "";
      if (!slug || [".", ".."].includes(slug) || !label) {
        throw new Error("Each CLOVA_AGENTS item must define a valid slug and label.");
      }
      agents.set(slug, label);
    }
  }
  return Array.from(agents, ([id, label]) => ({ id, label }));
}

function getClovaConfig(path: string) {
  const baseUrl = process.env.CLOVA_API_BASE_URL?.trim();
  const apiKey = process.env.CLOVA_API_KEY?.trim();

  if (!baseUrl || !URL.canParse(baseUrl) || !apiKey) {
    return undefined;
  }

  const endpoint = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    return undefined;
  }

  const basePath = endpoint.pathname.replace(/\/+$/, "");
  endpoint.pathname = basePath + path;

  return { endpoint, apiKey };
}

const AGENT_LIST_TTL_MS = 30_000;
let cachedAgents: { options: AgentOption[]; expiresAt: number } | undefined;
let refreshingAgents: Promise<AgentOption[]> | undefined;

async function discoverClovaAgents() {
  const config = getClovaConfig("/api/v2/external/agents");
  if (!config) return getConfiguredClovaAgents();

  const { endpoint, apiKey } = config;
  const signal = AbortSignal.timeout(5_000);
  const options = new Map<string, AgentOption>();
  endpoint.searchParams.set("limit", "1000");
  let skip = 0;
  while (true) {
    endpoint.searchParams.set("skip", String(skip));
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`Agent list request returned HTTP ${response.status}.`);
    }
    const page = readObject(await response.json());
    if (!Array.isArray(page?.agents) || typeof page.total !== "number" || !Number.isSafeInteger(page.total)) {
      throw new Error("Invalid agent list response.");
    }
    for (const item of page.agents) {
      const agent = readObject(item);
      const id = typeof agent?.agent_slug === "string" ? agent.agent_slug.trim() : "";
      const label = typeof agent?.name === "string" ? agent.name.trim() : "";
      if (id && ![".", ".."].includes(id) && label && agent?.is_deployed === true) {
        options.set(id, { id, label });
      }
    }
    skip += page.agents.length;
    if (skip >= page.total || page.agents.length === 0) break;
  }
  const defaultAgentId = getDefaultClovaAgentId();
  const defaultAgent = defaultAgentId ? options.get(defaultAgentId) : undefined;
  if (!defaultAgent) return [...options.values()];
  options.delete(defaultAgent.id);
  return [defaultAgent, ...options.values()];
}

export function getClovaAgents(): Promise<AgentOption[]> {
  if (cachedAgents && Date.now() < cachedAgents.expiresAt) return Promise.resolve(cachedAgents.options);
  refreshingAgents ??= discoverClovaAgents()
    .catch((error) => {
      console.warn("Could not refresh CLOVA agent list", error);
      return getConfiguredClovaAgents();
    })
    .then((options) => {
      cachedAgents = { options, expiresAt: Date.now() + AGENT_LIST_TTL_MS };
      return options;
    })
    .finally(() => { refreshingAgents = undefined; });
  return refreshingAgents;
}

function readObject(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function readTextParts(parts: unknown): string {
  if (!Array.isArray(parts)) return "";

  return parts
    .map((part) => readObject(part)?.text)
    .filter((text): text is string => typeof text === "string")
    .join("");
}

function readResultText(artifacts: unknown): string {
  if (!Array.isArray(artifacts)) return "";

  return artifacts
    .map(readObject)
    .filter((artifact) => artifact?.artifactId === "result")
    .map((artifact) => readTextParts(artifact?.parts))
    .join("");
}

function readReply(value: unknown, requestId: string): ChatResponse {
  const rpc = readObject(value);
  if (rpc?.jsonrpc !== "2.0" || rpc.id !== requestId || "error" in rpc) {
    return upstreamError;
  }

  const task = readObject(readObject(rpc.result)?.task);
  const status = readObject(task?.status);
  const contextId = task?.contextId;
  const taskId = task?.id;
  if (typeof contextId !== "string" || !contextId || typeof taskId !== "string" || !taskId) {
    return upstreamError;
  }

  switch (status?.state) {
    case "TASK_STATE_COMPLETED": {
      const text = readResultText(task?.artifacts);
      return text.trim() ? { status: "completed", text, contextId, taskId } : upstreamError;
    }
    case "TASK_STATE_INPUT_REQUIRED": {
      const text = readTextParts(readObject(status.message)?.parts);
      return text.trim() ? { status: "input_required", text, contextId, taskId } : upstreamError;
    }
    case "TASK_STATE_FAILED":
    case "TASK_STATE_CANCELED":
      return {
        status: "error",
        code: "task_failed",
        text: "에이전트가 답변을 완료하지 못했습니다.",
        contextId,
        taskId,
      };
    default:
      return upstreamError;
  }
}

export async function sendClovaMessage(
  { message, contextId, taskId }: ChatRequest,
  requestSignal: AbortSignal,
  agentSlug = getDefaultClovaAgentId(),
): Promise<ChatResponse> {
  const config = agentSlug && ![".", ".."].includes(agentSlug)
    ? getClovaConfig(`/api/v1/external/agents/v2/${encodeURIComponent(agentSlug)}/a2a`)
    : undefined;
  if (!config) {
    return {
      status: "error",
      code: "server_error",
      text: "에이전트 연결 설정을 확인해 주세요.",
    };
  }

  const requestId = randomUUID();
  const timeout = AbortSignal.timeout(CLOVA_TIMEOUT_MS);
  try {
    const response = await fetch(config.endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: requestId,
        method: "SendMessage",
        params: {
          message: {
            messageId: randomUUID(),
            role: "user",
            parts: [{ text: message }],
            contextId,
            taskId,
          },
        },
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([requestSignal, timeout]),
    });

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return response.status === 504 ? timeoutError : upstreamError;
    }

    const body: unknown = await response.json();
    return readReply(body, requestId);
  } catch {
    return timeout.aborted ? timeoutError : upstreamError;
  }
}
