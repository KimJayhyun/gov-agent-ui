export const requestCategories = ["기능 제안", "오류 신고", "기타"] as const;
export const requestLimit = 2000;

export function parseRequest(data: FormData) {
  const category = requestCategories.find(value => value === data.get("category"));
  const raw = data.get("content");
  const content = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
  if (!category) return { error: "요청 유형을 선택해 주세요." } as const;
  if (!content || content.length > requestLimit) {
    return { error: `요청 내용을 1~${requestLimit.toLocaleString("ko-KR")}자로 입력해 주세요.` } as const;
  }
  return { category, content } as const;
}
