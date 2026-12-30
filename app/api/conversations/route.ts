import { reactId, type ChatUpdate } from "../../../lib/chat-stream";
import { forgetGuest, readSession, rememberSession, renewGuest } from "../../../lib/server/chat-session";
import { type NextRequest, NextResponse } from "next/server";
import { isConversation, isHistoryId } from "../../../lib/chat-history";
import { revokeGuest, deleteConversations, loadDocumentConversation, beginTurn, finishTurn, saveDocument, importConversations, listConversations } from "../../../lib/server/chat-history";
import { getAgents, sendReactMessage } from "../../../lib/server/react-agent";
import { CLOVA_TIMEOUT_MS, getDefaultClovaAgentId, sendClovaMessage } from "../../../lib/server/clova-agent";

export const runtime = "nodejs";

const turnPattern = /^\d{1,10}(?:-\d{1,10}){3}$/;
const storageError = "대화 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Conversations saved before agent selection always belong to CLOVA.
function legacyAgentId(agents: { id: string }[]) {
  return getDefaultClovaAgentId() ?? agents.find(({ id }) => id !== reactId)?.id;
}

export async function GET(request: NextRequest) {
  try {
    const agents = await getAgents();
    const session = readSession(request);
    const response = respond({
      session: session?.session ?? "choice", sessionKey: session?.key,
      allowLegacyImport: session?.allowImport === true && process.env.DISABLE_LEGACY_IMPORT !== "1",
      conversations: session ? listConversations(session.owner) : [], agents,
      defaultAgentId: agents[0]?.id, legacyAgentId: legacyAgentId(agents),
    });
    if (session?.session === "remembered") renewGuest(request, response, session.owner);
    return response;
  } catch (error) {
    console.error("Could not load chat history", error);
    return respond({ error: storageError }, 500);
  }
}

export async function DELETE(request: NextRequest) {
  const input = await request.json().catch(() => null);
  const ids: unknown = input?.conversationIds;
  if (!Array.isArray(ids) || !ids.length || !ids.every(isHistoryId)) {
    return respond({ error: "삭제할 대화를 선택해 주세요." }, 400);
  }
  try {
    const key = request.headers.get("X-Chat-Session");
    const current = readSession(request, key ?? "");
    if (!current) return respond({ error: "대화 목록을 새로고침해 주세요." }, key ? 412 : 401);
    const result = deleteConversations(current.owner, current.key, [...new Set(ids)]);
    if (result.status !== 200) return respond({ error: "대화 목록이 변경되었습니다." }, result.status);
    return respond({ sessionKey: result.sessionKey });
  } catch (error) {
    console.error("Could not delete conversations", error);
    return respond({ error: storageError }, 500);
  }
}

export async function POST(request: NextRequest) {
  const input: unknown = await request.json().catch(() => undefined);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return respond({ error: "요청이 올바르지 않습니다." }, 400);
  }
  const { operation, consent, conversations, conversationId, turnId, message, agentId, artifactId, version, text, restoreVersion } = input as Record<string, unknown>;
  try {
    if (operation === "consent" && consent === true &&
        request.headers.get("content-type")?.split(";")[0].trim() === "application/json") {
      const response = respond({ consent: true });
      rememberSession(request, response);
      return response;
    }
    const expected = request.headers.get("X-Chat-Session");
    const current = readSession(request, expected ?? "");
    if (!current) {
      return respond({ error: "대화 목록을 새로고침해 주세요." }, expected ? 412 : 401);
    }
    const { owner } = current;
    if (operation === "revokeConsent" && consent === false) {
      if (current.session !== "remembered") return respond({ error: "저장 동의가 필요합니다." }, 400);
      if (!revokeGuest(owner, current.key)) return respond({ error: "대화 목록이 변경되었습니다." }, 412);
      return forgetGuest(respond({ revoked: true }));
    }
    const success = (response: NextResponse) =>
      current.session === "remembered" ? renewGuest(request, response, owner) : response;
    if (operation === "documents" && isHistoryId(conversationId)) {
      const conversation = loadDocumentConversation(owner, conversationId);
      return conversation ? success(respond({ conversation })) : respond({ error: "문서를 찾을 수 없습니다." }, 404);
    }
    const document = typeof artifactId === "string" && artifactId && !artifactId.includes("\0") &&
      typeof version === "number" && Number.isSafeInteger(version) && version > 0
      ? { artifactId, version } : undefined;
    if ((artifactId !== undefined || version !== undefined) && !document) {
      return respond({ error: "문서 정보가 올바르지 않습니다." }, 400);
    }
    const conflict = "작업이 만료되었거나 대화가 변경되었습니다. 최신 내용을 확인하고 다시 시도해 주세요.";
    if (operation === "saveDocument") {
      const change = restoreVersion ?? text;
      if (!isHistoryId(conversationId) || !document ||
          !(typeof change === "string" && change.trim() && restoreVersion === undefined ||
            typeof change === "number" && change === restoreVersion && Number.isSafeInteger(change) &&
            change > 0 && change < document.version)) {
        return respond({ error: "저장할 문서를 확인해 주세요." }, 400);
      }
      const conversation = saveDocument(owner, conversationId, document, change);
      return conversation ? success(respond({ conversation })) : respond({ error: conflict }, 409);
    }

    if (operation === "import" && current.allowImport && process.env.DISABLE_LEGACY_IMPORT !== "1" && Array.isArray(conversations) && conversations.every(isConversation)) {
      const defaultAgentId = legacyAgentId(await getAgents());
      importConversations(owner, conversations, defaultAgentId);
      return success(respond({ conversations: listConversations(owner) }));
    }

    if (operation !== "send" || !isHistoryId(conversationId) ||
        typeof turnId !== "string" || !turnPattern.test(turnId) ||
        typeof message !== "string" || !message.trim()) {
      return respond({ error: "요청이 올바르지 않습니다." }, 400);
    }

    const agents = await getAgents();
    const agent = agentId === undefined ? agents[0] : agents.find(({ id }) => id === agentId);
    if (!agent) return respond({ error: "사용 가능한 에이전트를 선택해 주세요." }, 400);
    const turn = beginTurn(owner, current.key, {
      id: conversationId, turn: turnId, message, agentId: agent.id, document,
      defaultAgentId: legacyAgentId(agents), timeoutMs: CLOVA_TIMEOUT_MS + 30_000,
    });
    if (turn.state === "changed") return respond({ error: conflict }, 412);
    if (turn.state === "stale") return respond({ error: conflict }, 409);
    if (turn.state === "agent_mismatch") return respond({ error: "다른 에이전트를 사용하려면 새 대화를 시작해 주세요." }, 409);
    if (turn.state === "busy") return respond({ error: "이 대화에서 답변을 기다리는 중입니다." }, 409);
    if (turn.state === "mismatch") return respond({ error: "이전 요청과 메시지가 일치하지 않습니다." }, 409);
    if (turn.state === "completed") return success(respond({ conversation: turn.conversation }));

    const { context, expiresAt } = turn;
    const currentDocument = document && turn.markdown ? { ...document, text: turn.markdown } : undefined;
    const chatRequest = context?.pendingTaskId
      ? { message, contextId: context.contextId, taskId: context.pendingTaskId }
      : { message, contextId: context?.contextId };
    const run = async (signal: AbortSignal, emit?: (event: ChatUpdate) => void) => {
      const reply = agent.id === reactId
        ? await sendReactMessage(chatRequest, signal, CLOVA_TIMEOUT_MS, emit, currentDocument, turn.documentIds)
        : await sendClovaMessage(chatRequest, signal, agent.id);
      return finishTurn(owner, conversationId, turnId, expiresAt, reply, document);
    };
    const accept = request.headers.get("accept");
    const ndjson = accept === "application/x-ndjson";
    if (agent.id === reactId && (ndjson || accept?.includes("text/event-stream"))) {
      const abort = new AbortController();
      const signal = AbortSignal.any([request.signal, abort.signal]);
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const emit = (event: unknown) => {
            if (signal.aborted) return;
            const json = JSON.stringify(event);
            controller.enqueue(encoder.encode(ndjson ? json + "\n" : `data: ${json}\n\n`));
          };
          // Document generation can be silent for minutes between updates.
          const heartbeat = setInterval(() => {
            if (!signal.aborted) controller.enqueue(encoder.encode(ndjson ? "\n" : ": ping\n\n"));
          }, 15_000);
          try {
            const conversation = await run(signal, ndjson ? event => {
              if (event.type === "statusUpdate" && event.text) emit({ delta: event.text });
            } : emit);
            emit(conversation ? { type: "done", conversation } : { type: "error", error: conflict });
          } catch (error) {
            console.error("Could not stream conversation", error);
            emit({ type: "error", error: storageError });
          } finally {
            clearInterval(heartbeat);
            if (!abort.signal.aborted) controller.close();
          }
        },
        cancel() { abort.abort(); },
      });
      return success(new NextResponse(stream, { headers: {
        "Content-Type": ndjson ? "application/x-ndjson; charset=utf-8" : "text/event-stream; charset=utf-8",
        "Cache-Control": "private, no-store, no-transform",
        "X-Accel-Buffering": "no",
      } }));
    }
    const conversation = await run(request.signal);
    return conversation ? success(respond({ conversation })) : respond({ error: conflict }, 409);
  } catch (error) {
    console.error("Could not save chat history", error);
    return respond({ error: storageError }, 500);
  }
}
