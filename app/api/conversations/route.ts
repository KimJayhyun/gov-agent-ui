import { forgetGuest, readSession, rememberSession, renewGuest } from "../../../lib/server/chat-session";
import { type NextRequest, NextResponse } from "next/server";
import { isHistoryId } from "../../../lib/chat-history";
import { revokeGuest, deleteConversations, loadDocumentConversation, saveDocument, listConversations } from "../../../lib/server/chat-history";
import { getAgents } from "../../../lib/server/react-agent";

import { respond, storageError, conflict, documentRef } from "../../../lib/server/chat-http";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const agents = await getAgents();
    const session = readSession(request);
    const response = respond({
      session: session?.session ?? "choice", sessionKey: session?.key, ownerTag: session?.ownerTag,
      conversations: session ? listConversations(session.owner) : [], agents,
    });
    if (session?.session === "remembered") renewGuest(request, response, session.owner);
    return response;
  } catch (error) {
    console.error("Could not load chat history", error);
    return respond({ error: storageError }, 500);
  }
}

export async function DELETE(request: NextRequest) {
  const input = await request.json().catch(() => null);
  const ids: unknown = input?.conversationIds;
  const failedIds: unknown = input?.failedIds ?? [];
  if (!Array.isArray(ids) || !ids.length || !ids.every(isHistoryId) ||
      !Array.isArray(failedIds) || !failedIds.every(id => ids.includes(id))) {
    return respond({ error: "삭제할 대화를 선택해 주세요." }, 400);
  }
  try {
    const key = request.headers.get("X-Chat-Session");
    const current = readSession(request, key ?? "");
    if (!current) return respond({ error: "대화 목록을 새로고침해 주세요." }, key ? 412 : 401);
    const result = deleteConversations(current.owner, current.key, [...new Set(ids)], new Set<string>(failedIds));
    if (result.status !== 200) return respond({ error: "대화 목록이 변경되었습니다." }, result.status);
    return respond({ sessionKey: result.sessionKey });
  } catch (error) {
    console.error("Could not delete conversations", error);
    return respond({ error: storageError }, 500);
  }
}

export async function POST(request: NextRequest) {
  const input: unknown = await request.json().catch(() => undefined);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return respond({ error: "요청이 올바르지 않습니다." }, 400);
  }
  const { operation, consent, conversationId, artifactId, version, text, restoreVersion } = input as Record<string, unknown>;
  try {
    if (operation === "consent" && consent === true &&
        request.headers.get("content-type")?.split(";")[0].trim() === "application/json") {
      const response = respond({ consent: true });
      rememberSession(request, response);
      return response;
    }
    const expected = request.headers.get("X-Chat-Session");
    if (operation === "checkConsent" && expected && !request.headers.has("X-Temporary-Chat")) {
      // A lost revoke response can leave the browser holding an invalid cookie.
      const session = readSession(request);
      if (!session) return forgetGuest(respond({ session: "choice" }));
      return respond({ session: session.session, ownerTag: session.ownerTag });
    }
    const current = readSession(request, expected ?? "");
    if (!current) {
      return respond({ error: "대화 목록을 새로고침해 주세요." }, expected ? 412 : 401);
    }
    const { owner } = current;
    if (operation === "revokeConsent" && consent === false) {
      if (current.session !== "remembered") return respond({ error: "저장 동의가 필요합니다." }, 400);
      if (!revokeGuest(owner, current.key)) return respond({ error: "대화 목록이 변경되었습니다." }, 412);
      return forgetGuest(respond({ revoked: true }));
    }
    const success = (response: NextResponse) =>
      current.session === "remembered" ? renewGuest(request, response, owner) : response;
    if (operation === "documents" && isHistoryId(conversationId)) {
      const conversation = loadDocumentConversation(owner, conversationId);
      return conversation ? success(respond({ conversation })) : respond({ error: "문서를 찾을 수 없습니다." }, 404);
    }
    const document = documentRef(artifactId, version);
    if ((artifactId !== undefined || version !== undefined) && !document) {
      return respond({ error: "문서 정보가 올바르지 않습니다." }, 400);
    }
    if (operation === "saveDocument") {
      const change = restoreVersion ?? text;
      if (!isHistoryId(conversationId) || !document ||
          !(typeof change === "string" && change.trim() && restoreVersion === undefined ||
            typeof change === "number" && change === restoreVersion && Number.isSafeInteger(change) &&
            change > 0 && change < document.version)) {
        return respond({ error: "저장할 문서를 확인해 주세요." }, 400);
      }
      const conversation = saveDocument(owner, conversationId, document, change);
      return conversation ? success(respond({ conversation })) : respond({ error: conflict }, 409);
    }

    return respond({ error: "요청이 올바르지 않습니다." }, 400);
  } catch (error) {
    console.error("Could not save chat history", error);
    return respond({ error: storageError }, 500);
  }
}
