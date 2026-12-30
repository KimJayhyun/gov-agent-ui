"use server";

import { parseRequest } from "../../lib/request-contract";
import { saveUserRequest } from "../../lib/server/requests";

export async function submitRequest(data: FormData, key: string) {
  const request = parseRequest(data);
  if (request.error) return { error: request.error };
  if (typeof key !== "string" || !/^\d{1,10}(-\d{1,10}){3}$/.test(key)) {
    return { error: "접수 정보가 올바르지 않습니다. 다시 시도해 주세요." };
  }
  try {
    return { id: saveUserRequest(request.category, request.content, key) };
  } catch (error) {
    console.error("Could not save user request", error);
    return { error: "요청을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요." };
  }
}
