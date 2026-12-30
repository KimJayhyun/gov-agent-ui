import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { activeGuest, createGuest, guestLifetimeSeconds, touchGuest, temporarySessionKey } from "./chat-history";

const cookieName = "gov-agent-history-consented";
const legacyCookieName = "gov-agent-history";
const sessionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const temporaryPattern = /^[a-f0-9]{32}$/;

function readCookieOwner(request: NextRequest, name: string) {
  const owner = request.cookies.get(name)?.value;
  return owner && sessionPattern.test(owner) ? owner : undefined;
}

function readTemporaryOwner(request: NextRequest) {
  const token = request.headers.get("X-Temporary-Chat");
  return token && temporaryPattern.test(token)
    ? `temporary:${token}`
    : undefined;
}

export function rememberSession(request: NextRequest, response: NextResponse) {
  const cookieOwner = readCookieOwner(request, cookieName);
  const previous = cookieOwner ?? readCookieOwner(request, legacyCookieName);
  const owner = previous && activeGuest(previous) ? previous : randomUUID();
  if (owner !== previous) createGuest(owner);
  else if (!touchGuest(owner)) throw new Error("Guest session expired");
  setGuestCookie(request, response, owner);
  if (request.cookies.has(legacyCookieName))
    response.cookies.delete(legacyCookieName);
}

export function forgetGuest(response: NextResponse) {
  response.cookies.delete(cookieName);
  response.cookies.delete(legacyCookieName);
  return response;
}

export function renewGuest(request: NextRequest, response: NextResponse, owner: string) {
  if (touchGuest(owner)) setGuestCookie(request, response, owner);
  return response;
}

function setGuestCookie(request: NextRequest, response: NextResponse, owner: string) {
  response.cookies.set(cookieName, owner, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "strict",
    path: "/",
    maxAge: guestLifetimeSeconds,
  });
}

export function readSession(request: NextRequest, expected?: string) {
  const temporary = readTemporaryOwner(request);
  if (request.headers.has("X-Temporary-Chat")) {
    if (!temporary) return;
    const key = temporarySessionKey(temporary, expected);
    if (key) return { owner: temporary, session: "temporary", key };
    return;
  }
  const owner = readCookieOwner(request, cookieName);
  if (!owner) return;
  const guest = activeGuest(owner);
  if (!guest) return;
  // Only expose a comparison value to the browser, never the cookie credential.
  const key = guest.history_key ?? createHash("sha256").update(owner).digest("hex");
  if (expected !== undefined && key !== expected) return;
  return { owner, session: "remembered", key, allowImport: guest.history_key === null };
}
