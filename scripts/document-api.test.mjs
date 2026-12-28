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
  const keys = new Map();
  for (const cookie of [owner, other]) {
    const result = await (await fetch(url, { headers: { cookie } })).json();
    keys.set(cookie, result.sessionKey);
  }
  async function post(body, status = 200, cookie = owner, headers = {}) {
    const sessionHeaders = keys.has(cookie) ? { "X-Chat-Session": keys.get(cookie) } : {};
    const response = await fetch(url, { method: "POST", headers: { cookie, "Content-Type": "application/json", ...sessionHeaders, ...headers },
      body: JSON.stringify({ ...body, conversationId: "conversation" }) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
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
    db.prepare("UPDATE temporary_sessions SET last_activity = ? WHERE owner_id = ?")
      .run(Date.now() - 86_400_000, temporaryOwner);
    await post(send, 412, "", temporaryHeaders);
    for (const table of ["messages", "document_versions", "conversations", "temporary_sessions"]) {
      assert.equal(db.prepare(`SELECT 1 FROM ${table} WHERE owner_id = ?`).get(temporaryOwner), undefined);
    }
    const renewed = await (await fetch(url, { headers: temporaryHeaders })).json();
    assert.notEqual(renewed.sessionKey, temporarySession.sessionKey);
    assert.deepEqual(renewed.conversations, []);
    assert.deepEqual((await post(load)).documents, fourth.documents);
  } finally {
    db.close();
  }
});
