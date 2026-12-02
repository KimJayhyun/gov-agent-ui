import type { ChatRequest, ChatResponse } from "./chat-contract";

const contextId = "00000000-0000-4000-8000-000000000001";
const followUpTaskId = "00000000-0000-4000-8000-000000000003";

export const chatFixtures = {
  completed: {
    request: { message: "주민등록표 등본은 어떻게 발급받나요?" },
    httpStatus: 200,
    response: {
      status: "completed",
      text: "모의 에이전트 응답입니다.",
      contextId,
      taskId: "00000000-0000-4000-8000-000000000002",
    },
  },
  inputRequired: {
    request: { message: "/ask", contextId },
    httpStatus: 200,
    response: {
      status: "input_required",
      text: "어느 지역을 기준으로 안내해 드릴까요?",
      contextId,
      taskId: followUpTaskId,
    },
  },
  resumed: {
    request: { message: "서울", contextId, taskId: followUpTaskId },
    httpStatus: 200,
    response: {
      status: "completed",
      text: "서울을 기준으로 한 모의 에이전트 응답입니다.",
      contextId,
      taskId: followUpTaskId,
    },
  },
  taskFailed: {
    request: { message: "/fail", contextId },
    httpStatus: 200,
    response: {
      status: "error",
      code: "task_failed",
      text: "에이전트가 답변을 완료하지 못했습니다.",
      contextId,
      taskId: "00000000-0000-4000-8000-000000000004",
    },
  },
  upstreamError: {
    request: { message: "안녕하세요" },
    httpStatus: 502,
    response: {
      status: "error",
      code: "upstream_error",
      text: "에이전트에 연결하지 못했습니다.",
    },
  },
} satisfies Record<
  string,
  { request: ChatRequest; httpStatus: number; response: ChatResponse }
>;
