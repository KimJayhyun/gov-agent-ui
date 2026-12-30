import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { transaction } from "./database";
import { feedbackClient } from "./feedback-client";
import { takeFeedbackSlot } from "./feedback-limits";

const cookieName = "feedback-admin";
const lifetime = 60 * 60;
const options = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/admin/feedback",
} as const;

function adminPassword() {
  return (process.env.FEEDBACK_ADMIN_PASSWORD ?? process.env.REQUEST_ADMIN_PASSWORD)?.trim();
}

export function adminConfigured() {
  return Boolean(adminPassword());
}

function matches(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function signature(key: string, expires: string) {
  return createHmac("sha256", key).update(`feedback-admin:${expires}`).digest("hex");
}

export async function loginAdmin(input: string) {
  const key = adminPassword();
  if (!key) return "invalid";
  const client = await feedbackClient();
  const allowed = transaction(db => takeFeedbackSlot(db, "login", client));
  if (!allowed) return "limited";
  if (!matches(input, key)) return "invalid";
  const expires = String(Date.now() + lifetime * 1000);
  (await cookies()).set(cookieName, `${expires}.${signature(key, expires)}`, {
    ...options, maxAge: lifetime,
  });
  return "ok";
}

export async function isAdmin() {
  const key = adminPassword();
  const value = (await cookies()).get(cookieName)?.value;
  if (!key || !value) return false;
  const [expires, mac] = value.split(".");
  return Number(expires) > Date.now() && !!mac && matches(signature(key, expires), mac);
}

export async function clearAdminSession() {
  (await cookies()).set(cookieName, "", { ...options, maxAge: 0 });
}
