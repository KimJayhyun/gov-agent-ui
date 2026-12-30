"use server";

import { parseFeedback } from "../../lib/feedback/contract";
import { saveUserFeedback } from "../../lib/feedback/server/repository";
import { getClientId } from "../../lib/feedback/server/client-id";

export async function submitFeedback(data: FormData, key: string) {
  const feedback = parseFeedback(data);
  if (feedback.error) return { error: feedback.error };
  if (typeof key !== "string" || !/^\d{1,10}(-\d{1,10}){3}$/.test(key)) {
    return { error: "접수 정보가 올바르지 않습니다. 다시 시도해 주세요." };
  }
  try {
    const id = saveUserFeedback(feedback.category, feedback.content, key, await getClientId());
    if (!id) return { error: "의견 접수가 많습니다. 1분 후 다시 제출해 주세요." };
    return { id };
  } catch (error) {
    console.error("Could not save feedback", error);
    return { error: "의견을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요." };
  }
}
