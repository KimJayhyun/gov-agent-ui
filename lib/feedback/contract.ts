export const feedbackCategories = ["기능 제안", "오류 신고", "기타"] as const;
export const feedbackLimit = 2000;
export const feedbackLabels = {
  received: "접수",
  processing: "처리 중",
  completed: "완료",
} as const;
export type FeedbackStatus = keyof typeof feedbackLabels;
export const feedbackStatuses = Object.keys(feedbackLabels) as FeedbackStatus[];

export type FeedbackInput = {
  category: (typeof feedbackCategories)[number];
  content: string;
};
export type FeedbackSubmission = FeedbackInput & { key: string };
export type StatusChange = { id: number; previous: FeedbackStatus; status: FeedbackStatus };
export type FeedbackCursor = { direction: "older" | "newer"; id: number };

type ValidationError = { error: string };

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === "string" && Object.hasOwn(feedbackLabels, value);
}

export function parseFeedback(data: FormData): FeedbackInput | ValidationError {
  const selected = data.get("category");
  const category = feedbackCategories.find(value => value === selected);
  const raw = data.get("content");
  const content = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
  if (!category) return { error: "의견 유형을 선택해 주세요." };
  if (content.includes("\0")) {
    return { error: "의견에 표시할 수 없는 문자가 있습니다. 해당 부분을 지우고 다시 입력해 주세요." };
  }
  if (!content || content.length > feedbackLimit) {
    return { error: `의견 내용을 1~${feedbackLimit.toLocaleString("ko-KR")}자로 입력해 주세요.` };
  }
  return { category, content };
}

// Reuse the key if the server saved the feedback but its response was lost.
export function prepareSubmission(input: FeedbackInput, previous: FeedbackSubmission | null): FeedbackSubmission {
  if (previous?.category === input.category && previous.content === input.content) return previous;
  return { ...input, key: crypto.getRandomValues(new Uint32Array(4)).join("-") };
}

export function isSubmissionKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,10}(-\d{1,10}){3}$/.test(value);
}

function receiptId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function parseStatusChange(form: FormData): StatusChange | ValidationError {
  const id = receiptId(form.get("id"));
  const previous = form.get("previous");
  const status = form.get("status");
  if (!id || !isFeedbackStatus(previous) || !isFeedbackStatus(status)) {
    return { error: "접수 번호와 상태를 확인해 주세요." };
  }
  if (previous === status) return { error: "변경할 상태를 선택해 주세요." };
  return { id, previous, status };
}

export function parseCursor(params: Record<string, string | string[] | undefined>): FeedbackCursor | undefined {
  const { older, newer } = params;
  if (older !== undefined && newer !== undefined) return;
  const id = receiptId(older ?? newer);
  if (id) return { direction: older !== undefined ? "older" : "newer", id };
}
