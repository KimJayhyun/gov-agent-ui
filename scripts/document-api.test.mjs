// Run after npm run build. Both HTTP servers and SQLite are local to this test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("CLABI document versions, isolation, retries and expired turns", { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "clabi-documents-"));
  const path = join(dir, "history.sqlite");
  const previous = new DatabaseSync(path);
  const day = 86_400_000;
  const now = Date.now();
  const scheduled = new Date(now).setUTCHours(18, 0, 0, 0);
  const cleanup = scheduled <= now ? scheduled : scheduled - day;
  const cutoff = cleanup - 365 * day;
  previous.exec(`
    CREATE TABLE conversations (
      owner_id TEXT NOT NULL, id TEXT NOT NULL, updated_at INTEGER NOT NULL,
      context_id TEXT, pending_task_id TEXT, active_turn TEXT,
      active_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner_id, id)
    ) STRICT;
    INSERT INTO conversations (owner_id, id, updated_at)
      VALUES ('legacy-owner', 'first', 100), ('legacy-owner', 'second', ${now}),
             ('expired', 'first', ${cutoff}), ('recent', 'first', ${cutoff + 1});
    CREATE TABLE messages (
      sequence INTEGER PRIMARY KEY, owner_id TEXT NOT NULL, conversation_id TEXT NOT NULL,
      id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL,
      UNIQUE(owner_id, conversation_id, id),
      FOREIGN KEY(owner_id, conversation_id) REFERENCES conversations(owner_id, id)
    ) STRICT;
    INSERT INTO messages(owner_id, conversation_id, id, kind, text)
      SELECT owner_id, id, 'msg', 'user', 'hello' FROM conversations;
    CREATE TABLE document_versions (
      owner_id TEXT NOT NULL, conversation_id TEXT NOT NULL, artifact_id TEXT NOT NULL,
      version INTEGER NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(owner_id, conversation_id, artifact_id, version),
      FOREIGN KEY(owner_id, conversation_id) REFERENCES conversations(owner_id, id)
    ) STRICT;
    INSERT INTO document_versions
      SELECT owner_id, id, 'doc', 1, 'draft', 'agent', updated_at FROM conversations;
  `);
  previous.close();
  const agent = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const { id, params } = JSON.parse(raw);
    const prompt = params.message.parts[0].text;
    const edit = prompt.includes("document_id");
    const content = edit ? JSON.parse(prompt.split("\n").at(-1)).content + " 수정" : "# 초안";
    if (prompt.startsWith("expire")) {
      const db = new DatabaseSync(path);
      db.exec("UPDATE conversations SET active_until = 0");
      db.close();
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ id, jsonrpc: "2.0", result: {
      kind: "task", id: "task", contextId: "context", status: { state: "completed" },
      artifacts: [{ artifactId: edit ? "temporary" : "doc", parts: [{ text: content }],
        metadata: { document_action: edit ? "revise" : "create" } }],
    } }));
  });
  const agentPort = await listen(agent);
  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  await once(probe, "close");
  const ui = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, CHAT_DB_PATH: path, REACT_AGENT_ENABLED: "true",
      REACT_AGENT_URL: `http://127.0.0.1:${agentPort}`, CLOVA_API_KEY: "", CLOVA_API_BASE_URL: "" },
    stdio: "inherit",
  });
  t.after(async () => {
    agent.close();
    agent.closeAllConnections();
    if (ui.exitCode === null && ui.signalCode === null) {
      const stopped = once(ui, "exit");
      ui.kill();
      await stopped;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${port}/api/conversations`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(url).then(r => r.ok, () => false)) break;
    await delay(100);
  }
  const firstVisit = await fetch(url);
  assert.equal(firstVisit.headers.get("set-cookie"), null);
  assert.equal((await firstVisit.json()).session, "choice");
  const withoutConsent = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operation: "consent", consent: false }),
  });
  assert.equal(withoutConsent.headers.get("set-cookie"), null);

  async function session(cookie) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie && { cookie }) },
      body: JSON.stringify({ operation: "consent", consent: true }),
    });
    assert.equal(response.status, 200);
    const saved = response.headers.getSetCookie().find(value => value.startsWith("gov-agent-history-consented="));
    assert.match(saved, /; Max-Age=31536000(?:;|$)/i);
    assert.match(saved, /; HttpOnly(?:;|$)/i);
    return saved.split(";")[0];
  }
  const owner = await session();
  const other = await session();
  const ownerId = owner.split("=")[1];
  const initial = new DatabaseSync(path);
  const guest = initial.prepare("SELECT * FROM users WHERE owner_id = ?").get(ownerId);
  const migrated = initial.prepare("SELECT * FROM users WHERE owner_id = 'legacy-owner'").get();
  for (const table of ["users", "conversations", "messages", "document_versions"]) {
    const exists = initial.prepare(`SELECT 1 FROM ${table} WHERE owner_id = ?`);
    assert.equal(exists.get("expired"), undefined, table);
    assert.ok(exists.get("recent"), table);
  }
  initial.close();
  assert.equal(guest.type, "guest");
  assert.equal(guest.expires_at - guest.created_at, 365 * 86_400_000);
  assert.equal(migrated.created_at, 100);
  assert.equal(migrated.last_active_at, now);
  assert.equal(migrated.expires_at, now + 365 * day);
  const keys = new Map();
  for (const cookie of [owner, other]) {
    const response = await fetch(url, { headers: { cookie } });
    assert.equal(response.headers.get("set-cookie").split(";")[0], cookie);
    assert.match(response.headers.get("set-cookie"), /Max-Age=31536000/i);
    const result = await response.json();
    keys.set(cookie, result.sessionKey);
  }
  async function post(body, status = 200, cookie = owner, headers = {}) {
    const sessionHeaders = keys.has(cookie) ? { "X-Chat-Session": keys.get(cookie) } : {};
    const response = await fetch(url, { method: "POST", headers: { cookie, "Content-Type": "application/json", ...sessionHeaders, ...headers },
      body: JSON.stringify({ conversationId: "conversation", ...body }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    if (status === 200 && keys.has(cookie) && !headers["X-Temporary-Chat"]) {
      assert.equal(response.headers.get("set-cookie").split(";")[0], cookie);
    } else {
      assert.equal(response.headers.get("set-cookie"), null);
    }
    return data.conversation;
  }

  const send = { operation: "send", agentId: "agent-work:react", message: "초안", turnId: "1-1-1-1" };
  const save = { operation: "saveDocument", artifactId: "doc", version: 1, text: "# 직접 편집" };
  const load = { operation: "documents" };
  await post(send, 412, other, { "X-Chat-Session": keys.get(owner) });
  const draft = await post(send);
  assert.equal(draft.documents.length, 1);
  await post(load, 404, other);
  await post(save, 409, other);
  assert.equal((await post(save)).documents[1].text, save.text);
  await post(save, 409);
  const revise = { ...send, turnId: "1-2-1-1", artifactId: "doc", version: 2, message: "수정" };
  await post({ ...revise, version: 1 }, 409);
  const third = await post(revise);
  assert.equal(third.documents[2].artifactId, "doc");
  assert.equal(third.documents[2].text, save.text + " 수정");
  assert.equal((await post(revise)).documents.length, 3);
  await post({ ...revise, version: 3 }, 409);
  await post({ ...revise, artifactId: "other" }, 409);
  const fourth = await post({ operation: "saveDocument", artifactId: "doc", version: 3, restoreVersion: 1 });
  assert.equal(fourth.documents[3].text, draft.documents[0].text);
  await post({ ...revise, turnId: "1-3-1-1", version: 4, message: "expire" }, 409);
  assert.deepEqual((await post(load)).documents, fourth.documents);
  const list = await (await fetch(url, { headers: { cookie: owner } })).json();
  assert.equal(list.session, "remembered");
  assert.equal(list.conversations[0].hasDocuments, true);
  assert.equal(list.conversations[0].documents, undefined);

  const legacy = owner.replace("gov-agent-history-consented=", "gov-agent-history=");
  const revisited = new DatabaseSync(path);
  const updated = revisited.prepare("SELECT * FROM users WHERE owner_id = ?").get(ownerId);
  revisited.prepare("UPDATE users SET expires_at = 0 WHERE owner_id = ?").run(other.split("=")[1]);
  revisited.close();
  const expired = await fetch(url, { headers: { cookie: other } });
  assert.equal(expired.headers.get("set-cookie"), null);
  assert.equal((await expired.json()).session, "choice");
  assert.notEqual(await session(other), other);
  const removed = "gov-agent-history-consented=00000000-0000-4000-8000-000000000001";
  const missing = await fetch(url, { headers: { cookie: removed } });
  assert.equal(missing.headers.get("set-cookie"), null);
  assert.equal((await missing.json()).session, "choice");
  assert.notEqual(await session(removed), removed);
  assert.equal(updated.created_at, guest.created_at);
  assert.equal(updated.expires_at - updated.last_active_at, 365 * 86_400_000);
  assert.ok(updated.expires_at > guest.expires_at);
  assert.ok(updated.last_active_at > guest.last_active_at);
  const beforeConsent = await fetch(url, { headers: { cookie: legacy } });
  assert.equal(beforeConsent.headers.get("set-cookie"), null);
  assert.deepEqual((await beforeConsent.json()).conversations, []);
  await post(load, 401, legacy);
  assert.equal(await session(legacy), owner);

  const temporaryHeaders = { "X-Temporary-Chat": "a".repeat(32) };
  const temporary = await fetch(url, { headers: { ...temporaryHeaders, cookie: legacy } });
  assert.equal(temporary.headers.get("set-cookie"), null);
  const temporarySession = await temporary.json();
  temporaryHeaders["X-Chat-Session"] = temporarySession.sessionKey;
  assert.equal(temporarySession.session, "temporary");
  assert.equal(temporarySession.allowLegacyImport, false);
  assert.deepEqual(temporarySession.conversations, []);
  await post(load, 404, owner, temporaryHeaders);
  assert.equal((await post({ ...send, message: "임시 대화" }, 200, "", temporaryHeaders)).entries[0].text, "임시 대화");
  assert.equal((await post(load, 200, "", temporaryHeaders)).entries[0].text, "임시 대화");
  await post(load, 401, "");
  const freshTemporary = await fetch(url, { headers: { "X-Temporary-Chat": "b".repeat(32) } });
  assert.deepEqual((await freshTemporary.json()).conversations, []);
  const db = new DatabaseSync(path);
  try {
    const temporaryOwner = "temporary:" + temporaryHeaders["X-Temporary-Chat"];
    const user = db.prepare("SELECT * FROM users WHERE owner_id = ?").get(temporaryOwner);
    assert.equal(user.type, "temporary");
    assert.equal(user.expires_at - user.last_active_at, 86_400_000);
    db.prepare("UPDATE temporary_sessions SET last_activity = ? WHERE owner_id = ?")
      .run(Date.now() - 86_400_000 - 60_000, temporaryOwner);
    await post(send, 412, "", temporaryHeaders);
    for (const table of ["messages", "document_versions", "conversations", "temporary_sessions", "users"]) {
      assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE owner_id = ?`).get(temporaryOwner), undefined);
    }
    const renewed = await (await fetch(url, { headers: temporaryHeaders })).json();
    assert.notEqual(renewed.sessionKey, temporarySession.sessionKey);
    assert.deepEqual(renewed.conversations, []);
    assert.deepEqual((await post(load)).documents, fourth.documents);
    async function remove(conversationIds, status, headers = { cookie: owner, "X-Chat-Session": keys.get(owner) }) {
      const response = await fetch(url, {
        method: "DELETE", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ conversationIds }),
      });
      assert.equal(response.status, status);
      return response.json();
    }
    await post({ operation: "clearHistory", confirm: true }, 400);
    await remove([], 400);
    await remove([null], 400);
    await remove(["conversation"], 401, {});
    await remove(["conversation"], 412, { cookie: owner, "X-Chat-Session": "stale" });
    const token = { "X-Temporary-Chat": temporaryHeaders["X-Temporary-Chat"] };
    const newHeaders = { ...token, "X-Chat-Session": renewed.sessionKey };
    await post(send, 200, "", newHeaders);
    const deletion = await remove(["conversation"], 200);
    await post(send, 412);
    const afterClear = await (await fetch(url, { headers: { cookie: owner } })).json();
    assert.equal(afterClear.session, "remembered");
    assert.equal(afterClear.allowLegacyImport, false);
    assert.deepEqual(afterClear.conversations, []);
    assert.notEqual(afterClear.sessionKey, keys.get(owner));
    assert.equal(afterClear.sessionKey, deletion.sessionKey);
    keys.set(owner, afterClear.sessionKey);
    for (const table of ["conversations", "messages", "document_versions"]) {
      assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE owner_id = ?`).get(ownerId), undefined);
    }
    await post(load, 404);
    await post(send);
    await post(load, 200, "", newHeaders);
    await remove(["conversation"], 200, newHeaders);
    const afterTemporaryClear = await (await fetch(url, { headers: token })).json();
    assert.equal(afterTemporaryClear.session, "temporary");
    assert.deepEqual(afterTemporaryClear.conversations, []);
    await post(load);
    await post({ ...send, conversationId: "second" });
    await post({ ...send, conversationId: "third" });
    await remove(["second", "missing"], 404);
    await post({ ...load, conversationId: "second" });
    const batch = await remove(["second", "third", "second"], 200);
    keys.set(owner, batch.sessionKey);
    await post({ ...load, conversationId: "second" }, 404);
    await post({ ...load, conversationId: "third" }, 404);
    await post(load);
    const revoke = { operation: "revokeConsent", consent: false };
    await post({ operation: "revokeConsent" }, 400);
    await post(revoke, 401, "");
    await post(revoke, 412, owner, { "X-Chat-Session": "stale" });
    const temporaryAccess = { ...token, "X-Chat-Session": afterTemporaryClear.sessionKey };
    await post(revoke, 400, owner, temporaryAccess);
    await post(send, 200, "", temporaryAccess);
    await post(load);
    const revoked = await fetch(url, {
      method: "POST",
      headers: { cookie: owner, "Content-Type": "application/json", "X-Chat-Session": keys.get(owner) },
      body: JSON.stringify(revoke),
    });
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json()).revoked, true);
    const cookies = revoked.headers.getSetCookie();
    for (const name of ["gov-agent-history-consented", "gov-agent-history"]) {
      assert.match(cookies.find(value => value.startsWith(name + "=")), /Expires=Thu, 01 Jan 1970/i);
    }
    for (const table of ["users", "conversations", "messages", "document_versions"]) {
      assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE owner_id = ?`).get(ownerId), undefined, table);
    }
    await post(send, 412);
    await post(load, 200, "", temporaryAccess);
    const former = await fetch(url, { headers: { cookie: owner } });
    assert.equal(former.headers.get("set-cookie"), null);
    assert.equal((await former.json()).session, "choice");
    assert.notEqual(await session(owner), owner);
  } finally {
    db.close();
  }
});
