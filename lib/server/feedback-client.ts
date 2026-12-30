import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";

export async function feedbackClient() {
  // Only opt in when a trusted proxy overwrites this header with a single IP.
  if (process.env.FEEDBACK_TRUST_PROXY !== "1") return null;
  const ip = (await headers()).get("x-real-ip");
  if (!ip || !isIP(ip)) return null;
  return createHash("sha256").update(ip).digest("hex");
}
