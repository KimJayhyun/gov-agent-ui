"use server";

import { revalidatePath } from "next/cache";
import { isRequestStatus } from "../../../lib/request-contract";
import { clearAdminSession, isAdmin, loginAdmin } from "../../../lib/server/request-admin";
import { changeRequestStatus } from "../../../lib/server/requests";

export async function login(_: string, form: FormData) {
  const password = form.get("password");
  if (typeof password !== "string" || !(await loginAdmin(password))) {
    return "관리자 비밀번호를 확인해 주세요.";
  }
  return "";
}

export async function logout() {
  await clearAdminSession();
}

export async function updateStatus(_: string, form: FormData) {
  if (!(await isAdmin())) return "로그인이 만료되었습니다. 새로고침 후 다시 로그인해 주세요.";
  const id = Number(form.get("id"));
  const previous = form.get("previous");
  const status = form.get("status");
  if (!Number.isSafeInteger(id) || id < 1 || !isRequestStatus(previous) || !isRequestStatus(status)) {
    return "접수 번호와 상태를 확인해 주세요.";
  }
  try {
    if (!changeRequestStatus(id, previous, status)) {
      return "이미 변경된 요청입니다. 새로고침 후 확인해 주세요.";
    }
  } catch (error) {
    console.error("Could not update request status", error);
    return "상태를 저장하지 못했습니다. 다시 시도해 주세요.";
  }
  revalidatePath("/admin/requests");
  return "";
}
