"use server";

import { revalidatePath } from "next/cache";
import { isFeedbackStatus } from "../../../lib/feedback/contract";
import { clearAdminSession, isAdmin, loginAdmin } from "../../../lib/feedback/server/admin";
import { changeFeedbackStatus } from "../../../lib/feedback/server/repository";

export async function login(form: FormData) {
  const password = form.get("password");
  if (typeof password !== "string") return "관리자 비밀번호를 확인해 주세요.";
  const result = await loginAdmin(password);
  if (result === "limited") return "로그인 시도가 많습니다. 1분 후 다시 시도해 주세요.";
  if (result !== "ok") return "관리자 비밀번호를 확인해 주세요.";
  return "";
}

export async function logout() {
  await clearAdminSession();
}

export async function updateStatus(form: FormData) {
  if (!(await isAdmin())) return "로그인이 만료되었습니다. 새로고침 후 다시 로그인해 주세요.";
  const id = Number(form.get("id"));
  const previous = form.get("previous");
  const status = form.get("status");
  if (!Number.isSafeInteger(id) || id < 1 || !isFeedbackStatus(previous) || !isFeedbackStatus(status)) {
    return "접수 번호와 상태를 확인해 주세요.";
  }
  if (previous === status) return "변경할 상태를 선택해 주세요.";
  try {
    if (!changeFeedbackStatus(id, previous, status)) {
      return "이미 변경된 의견입니다. 새로고침 후 확인해 주세요.";
    }
  } catch (error) {
    console.error("Could not update feedback status", error);
    return "상태를 저장하지 못했습니다. 다시 시도해 주세요.";
  }
  revalidatePath("/admin/feedback");
  return "";
}
