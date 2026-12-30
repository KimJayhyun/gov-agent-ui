export const feedbackCategories = ["기능 제안", "오류 신고", "기타"] as const;
export const feedbackLimit = 2000;
export const feedbackLabels = {
  received: "접수",
  processing: "처리 중",
  completed: "완료",
} as const;
export type FeedbackStatus = keyof typeof feedbackLabels;
export const feedbackStatuses = Object.keys(feedbackLabels) as FeedbackStatus[];

export function isFeedbackStatus(value: unknown): value is FeedbackStatus {
  return typeof value === "string" && Object.hasOwn(feedbackLabels, value);
}

export function parseFeedback(data: FormData) {
  const category = feedbackCategories.find(value => value === data.get("category"));
  const raw = data.get("content");
  const content = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
  if (!category) return { error: "의견 유형을 선택해 주세요." } as const;
  if (content.includes("\0")) {
    return { error: "의견에 표시할 수 없는 문자가 있습니다. 해당 부분을 지우고 다시 입력해 주세요." } as const;
  }
  if (!content || content.length > feedbackLimit) {
    return { error: `의견 내용을 1~${feedbackLimit.toLocaleString("ko-KR")}자로 입력해 주세요.` } as const;
  }
  return { category, content } as const;
}
