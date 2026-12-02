import type { ChatRequest, ChatResponse } from "../../../lib/chat-contract";
import { sendClovaMessage } from "../../../lib/server/clova-agent";

const errorStatus = {
  invalid_request: 400,
  server_error: 500,
  upstream_error: 502,
  timeout: 504,
  task_failed: 200,
} satisfies Record<Extract<ChatResponse, { status: "error" }>["code"], number>;

const invalidRequest = {
  status: "error",
  code: "invalid_request",
  text: "메시지 또는 대화 정보가 올바르지 않습니다.",
} satisfies ChatResponse;

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isChatRequest(value: unknown): value is ChatRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const { message, contextId, taskId } = value as Record<string, unknown>;

  return (
    isNonBlankString(message) &&
    (contextId === undefined || isNonBlankString(contextId)) &&
    (taskId === undefined || (isNonBlankString(taskId) && isNonBlankString(contextId)))
  );
}

export async function POST(request: Request) {
  const input: unknown = await request.json().catch(() => undefined);
  const reply = isChatRequest(input)
    ? await sendClovaMessage(input, request.signal)
    : invalidRequest;

  return Response.json(reply, {
    status: reply.status === "error" ? errorStatus[reply.code] : 200,
  });
}
