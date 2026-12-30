import "server-only";
import { NextResponse } from "next/server";

export const storageError = "대화 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";

export function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export const conflict = "작업이 만료되었거나 대화가 변경되었습니다. 최신 내용을 확인하고 다시 시도해 주세요.";

export function documentRef(artifactId: unknown, version: unknown) {
  return typeof artifactId === "string" && artifactId && !artifactId.includes("\0") &&
    typeof version === "number" && Number.isSafeInteger(version) && version > 0
    ? { artifactId, version } : undefined;
}
