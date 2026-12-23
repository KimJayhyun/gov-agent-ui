import { randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { isConversation, isHistoryId } from "../../../lib/chat-history";
import { beginTurn, finishTurn, importConversations, listConversations } from "../../../lib/server/chat-history";
import { getAgents, reactId, sendReactMessage } from "../../../lib/server/react-agent";
import { CLOVA_TIMEOUT_MS, getDefaultClovaAgentId, sendClovaMessage } from "../../../lib/server/clova-agent";

export const runtime = "nodejs";

const cookieName = "gov-agent-history";
const sessionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const turnPattern = /^\d{1,10}(?:-\d{1,10}){3}$/;
const storageError = "대화 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Conversations saved before agent selection always belong to CLOVA.
function legacyAgentId(agents: { id: string }[]) {
  return getDefaultClovaAgentId() ?? agents.find(({ id }) => id !== reactId)?.id;
}

function readOwner(request: NextRequest) {
  const owner = request.cookies.get(cookieName)?.value;
  return owner && sessionPattern.test(owner) ? owner : undefined;
}

export async function GET(request: NextRequest) {
  try {
    const existingOwner = readOwner(request);
    const owner = existingOwner ?? randomUUID();
    const agents = await getAgents();
    const response = respond({
      allowLegacyImport: process.env.DISABLE_LEGACY_IMPORT !== "1",
      conversations: listConversations(owner), agents,
      defaultAgentId: agents[0]?.id, legacyAgentId: legacyAgentId(agents),
    });
    if (!existingOwner) {
      response.cookies.set(cookieName, owner, {
        httpOnly: true,
        secure: request.nextUrl.protocol === "https:",
        sameSite: "strict",
        path: "/",
        maxAge: 365 * 24 * 60 * 60,
      });
    }
    return response;
  } catch (error) {
    console.error("Could not load chat history", error);
    return respond({ error: storageError }, 500);
  }
}

export async function POST(request: NextRequest) {
  const owner = readOwner(request);
  if (!owner) return respond({ error: "대화 목록을 새로고침해 주세요." }, 401);

  const input: unknown = await request.json().catch(() => undefined);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return respond({ error: "요청이 올바르지 않습니다." }, 400);
  }
  const { operation, conversations, conversationId, turnId, message, agentId } = input as Record<string, unknown>;

  try {
    if (operation === "import" && process.env.DISABLE_LEGACY_IMPORT !== "1" && Array.isArray(conversations) && conversations.every(isConversation)) {
      const defaultAgentId = legacyAgentId(await getAgents());
      importConversations(owner, conversations, defaultAgentId);
      return respond({ conversations: listConversations(owner) });
    }

    if (operation !== "send" || !isHistoryId(conversationId) ||
        typeof turnId !== "string" || !turnPattern.test(turnId) ||
        typeof message !== "string" || !message.trim()) {
      return respond({ error: "요청이 올바르지 않습니다." }, 400);
    }

    const agents = await getAgents();
    const agent = agentId === undefined ? agents[0] : agents.find(({ id }) => id === agentId);
    if (!agent) return respond({ error: "사용 가능한 에이전트를 선택해 주세요." }, 400);
    const turn = beginTurn(owner, {
      id: conversationId, turn: turnId, message, agentId: agent.id,
      defaultAgentId: legacyAgentId(agents), timeoutMs: CLOVA_TIMEOUT_MS + 30_000,
    });
    if (turn.state === "agent_mismatch") return respond({ error: "다른 에이전트를 사용하려면 새 대화를 시작해 주세요." }, 409);
    if (turn.state === "busy") return respond({ error: "이 대화에서 답변을 기다리는 중입니다." }, 409);
    if (turn.state === "mismatch") return respond({ error: "이전 요청과 메시지가 일치하지 않습니다." }, 409);
    if (turn.state === "completed") return respond({ conversation: turn.conversation });

    const { context, expiresAt } = turn;
    const chatRequest = context?.pendingTaskId
      ? { message, contextId: context.contextId, taskId: context.pendingTaskId }
      : { message, contextId: context?.contextId };
    if (agent.id === reactId && request.headers.get("accept") === "application/x-ndjson") {
      const encoder = new TextEncoder();
      const abort = new AbortController();
      const signal = AbortSignal.any([request.signal, abort.signal]);
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          function write(event: unknown) {
            if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
          }
          try {
            const reply = await sendReactMessage(chatRequest, signal, CLOVA_TIMEOUT_MS,
              (delta) => write({ delta }));
            const conversation = finishTurn(owner, conversationId, turnId, expiresAt, reply);
            write(conversation ? { conversation } : { error: storageError });
          } catch (error) {
            console.error("Could not finish streamed conversation", error);
            write({ error: storageError });
          } finally {
            if (!abort.signal.aborted) controller.close();
          }
        },
        cancel() { abort.abort(); },
      });
      return new Response(body, { headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      } });
    }

    const reply = agent.id === reactId
      ? await sendReactMessage(chatRequest, request.signal, CLOVA_TIMEOUT_MS)
      : await sendClovaMessage(chatRequest, request.signal, agent.id);
    const conversation = finishTurn(owner, conversationId, turnId, expiresAt, reply);
    return conversation ? respond({ conversation }) : respond({ error: storageError }, 500);
  } catch (error) {
    console.error("Could not save chat history", error);
    return respond({ error: storageError }, 500);
  }
}
