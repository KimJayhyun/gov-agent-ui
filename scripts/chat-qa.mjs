// Run after next build. All data, clocks and upstream agents are local to this run.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const dir = await mkdtemp(join(tmpdir(), "gov-qa-"));
const path = join(dir, "test.sqlite3");
const results = {};
const cookie = "gov-agent-history-consented";
const day = 86400000;
const agent = createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.method === "GET") {
    res.end(
      JSON.stringify({
        total: 1,
        agents: [
          { name: "Test CLOVA", agent_slug: "test-clova", is_deployed: true },
        ],
      }),
    );
    return;
  }
  let data = "";
  for await (const chunk of req) data += chunk;
  const { id, method } = JSON.parse(data);
  const result = req.url.includes("test-clova")
    ? {
        task: {
          id: "job",
          contextId: "clova",
          status: { state: "TASK_STATE_COMPLETED" },
          artifacts: [
            { artifactId: "result", parts: [{ text: "CLOVA reply" }] },
          ],
        },
      }
    : {
        kind: "task",
        id: "job",
        contextId: "context",
        status: { state: "completed" },
        artifacts: [
          {
            artifactId: "doc",
            parts: [{ text: "# Report" }],
            metadata: { document_action: "create" },
          },
        ],
      };
  if (result.task && method === "SendStreamingMessage") {
    const { id: taskId, contextId, status, artifacts } = result.task;
    const artifact = artifacts[0];
    artifact.parts.push({ mediaType: "application/json", data: [{ ref: 1, document_title: "QA guide", snippet: "QA excerpt" }] });
    res.setHeader("Content-Type", "text/event-stream");
    for (const event of [
      { task: { id: taskId, contextId, status: { state: "TASK_STATE_SUBMITTED" } } },
      { artifactUpdate: { taskId, contextId, artifact, lastChunk: true } },
      { statusUpdate: { taskId, contextId, status } },
    ]) res.write(`data: ${JSON.stringify({ id, jsonrpc: "2.0", result: event })}\n\n`);
    res.end();
    return;
  }
  res.end(JSON.stringify({ id, jsonrpc: "2.0", result }));
});
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}
let ui, url, browser, db;
async function stop() {
  if (ui && ui.exitCode === null && !ui.signalCode) {
    const done = once(ui, "exit");
    ui.kill();
    await done;
  }
}
async function start(clock) {
  await stop();
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  url = "http://127.0.0.1:" + port;
  const upstream = "http://127.0.0.1:" + agent.address().port;
  // Only the disposable Next.js child observes the shifted time.
  const args = clock
    ? [
        "--import",
        "data:text/javascript," +
          encodeURIComponent(
            "const real=Date.now, shift=" +
              clock +
              "-real();Date.now=()=>real()+shift;",
          ),
      ]
    : [];
  ui = spawn(
    process.execPath,
    [
      ...args,
      "node_modules/next/dist/bin/next",
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    {
      env: {
        ...process.env,
        CHAT_DB_PATH: path,
        REACT_AGENT_ENABLED: "true",
        REACT_AGENT_URL: upstream,
        CLOVA_API_BASE_URL: upstream,
        CLOVA_API_KEY: "test",
        CLOVA_AGENTS: "",
        CLOVA_AGENT_SLUG: "",
      },
      windowsHide: true,
      stdio: "inherit",
    },
  );
  for (let n = 0; n < 100; n++) {
    if (
      await fetch(url + "/api/conversations").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await sleep(100);
  }
  throw Error("Next.js startup failed");
}

const btn = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, name) => btn(p, name).click();
const field = (p) => p.locator("#chat-input");
const chosen = "쿠키 저장 동의 철회",
  agree = "동의하고 저장",
  temporary = "이번 방문만 이용";
const visible = (p, name) => btn(p, name).waitFor();
const gone = (p, name) => btn(p, name).waitFor({ state: "detached" });
const current = async (c) =>
  (await c.cookies()).find((item) => item.name === cookie);
const focus = (p) => p.evaluate(() => window.dispatchEvent(new Event("focus")));
async function page(c) {
  const p = await c.newPage();
  await p.goto(url);
  return p;
}
async function consent(p) {
  await click(p, agree);
  await visible(p, chosen);
}
async function send(p, text) {
  await field(p).fill(text);
  const response = p.waitForResponse((r) => r.url() === url + "/api/chat");
  await click(p, "보내기");
  const r = await response;
  assert.equal(r.status(), 200);
  await visible(p, "보내기");
  return r;
}
function seed(owner, id = "Keep") {
  db.prepare(
    "INSERT INTO conversations(owner_id,id,agent_id,updated_at) VALUES(?,?,'agent-work:react',?)",
  ).run(owner, id, Date.now());
  db.prepare(
    "INSERT INTO messages(owner_id,conversation_id,id,kind,text) VALUES(?,?,'m','user',?)",
  ).run(owner, id, id);
  db.prepare(
    "INSERT INTO document_versions VALUES(?,?,'doc',1,'original','agent',?)",
  ).run(owner, id, Date.now());
}
async function edit(p) {
  await click(p, "Keep");
  await click(p, "문서 보기");
  await click(p, "편집");
  await p.getByLabel("Markdown 원문").fill("edited");
}
async function remove(p, id, accept = true) {
  await btn(p, id).hover();
  await click(p, id + " 메뉴");
  p.once("dialog", (d) => (accept ? d.accept() : d.dismiss()));
  await click(p, "삭제");
  if (accept) await gone(p, id);
}
const tables = [
  "users",
  "temporary_sessions",
  "conversations",
  "messages",
  "document_versions",
];
function empty(owner) {
  for (const table of tables)
    assert.equal(
      db.prepare("SELECT 1 FROM " + table + " WHERE owner_id=?").get(owner),
      undefined,
      table,
    );
}
async function run(n, test, { fresh = false, seeded = true } = {}) {
  const id = "TC-" + String(n).padStart(2, "0");
  const c = await browser.newContext();
  c.setDefaultTimeout(4000);
  try {
    const p = await page(c);
    let owner;
    if (!fresh) {
      await consent(p);
      owner = (await current(c)).value;
      if (seeded) {
        for (const name of ["Keep", "Drop", "Other"]) seed(owner, name);
        await p.reload();
        await visible(p, "Keep");
      }
    }
    let timer;
    try {
      await Promise.race([
        test({ p, c, owner }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error("Case timed out")), 20000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    results[id] = { state: "통과", note: "" };
  } catch (e) {
    console.error(id, e);
    results[id] = {
      state: "실패",
      note: e.message.split("\n")[0].slice(0, 140),
    };
    process.exitCode = 1;
  } finally {
    console.log(id, results[id].state);
    await c.close();
  }
}

async function basic() {
  await run(
    1,
    async ({ p, c }) => {
      await visible(p, agree);
      assert.ok(!(await current(c)));
      await consent(p);
      const item = await current(c);
      assert.ok(
        item.httpOnly &&
          item.sameSite === "Strict" &&
          /^[a-f0-9-]{36}$/.test(item.value),
      );
    },
    { fresh: true },
  );
  await run(2, async ({ p, c }) => {
    await send(p, "Saved");
    await p.reload();
    await visible(p, "Saved");
    await p.close();
    const q = await page(c);
    await visible(q, "Saved");
    assert.equal(await btn(q, "Saved").count(), 1);
    await click(q, "Saved");
    await visible(q, "문서 보기");
  });
  await run(3, async ({ p, c, owner }) => {
    const before = db
      .prepare("SELECT expires_at FROM users WHERE owner_id=?")
      .get(owner).expires_at;
    const response = p.waitForResponse((r) =>
      r.url().endsWith("/api/conversations"),
    );
    await p.reload();
    const header = await (await response).headerValue("set-cookie");
    assert.match(header, /Max-Age=31536000/i);
    assert.ok((await current(c)).value === owner);
    const row = db.prepare("SELECT * FROM users WHERE owner_id=?").get(owner);
    assert.ok(row.expires_at > before);
    assert.equal(row.expires_at - row.last_active_at, 365 * day);
  });
  await run(4, async ({ p }) => {
    const second = await browser.newContext();
    try {
      const q = await page(second);
      await consent(q);
      await send(q, "Private");
      await q.reload();
      await visible(q, "Private");
      await p.reload();
      await visible(p, "Keep");
      assert.equal(
        (await btn(q, "Keep").count()) + (await btn(p, "Private").count()),
        0,
      );
    } finally {
      await second.close();
    }
  });
  await run(
    5,
    async ({ p, c }) => {
      await click(p, temporary);
      await send(p, "Once");
      await visible(p, "Once");
      await p.reload();
      await click(p, temporary);
      await field(p).waitFor();
      assert.ok(!(await current(c)));
      assert.equal(await btn(p, "Once").count(), 0);
    },
    { fresh: true },
  );
  await run(6, async ({ p, c, owner }) => {
    await c.clearCookies();
    await p.reload();
    await consent(p);
    assert.ok((await current(c)).value !== owner);
    assert.equal(await btn(p, "Keep").count(), 0);
  });
  await run(7, async ({ p }) => {
    const r = await send(p, "Report QA");
    assert.match(r.headers()["content-type"], /text\/event-stream/);
    await visible(p, "편집");
    await p.reload();
    await click(p, "Report QA");
    await visible(p, "문서 보기");
  });
  await run(8, async ({ p }) => {
    await p.getByLabel("에이전트 선택").selectOption("test-clova");
    const response = await send(p, "Question");
    assert.match(response.headers()["content-type"], /text\/event-stream/);
    await send(p, "Follow up");
    await click(p, "Keep");
    await click(p, "Question");
    const replies = p.locator('article[data-kind="agent"]');
    await replies.nth(1).waitFor();
    for (const text of await replies.allTextContents())
      assert.match(text, /CLOVA reply/);
    await replies.first().getByText("QA guide", { exact: false }).click();
    await replies.first().getByText("QA excerpt").waitFor();
  });
  await run(9, async ({ p, owner }) => {
    await edit(p);
    await click(p, "저장");
    await p.getByLabel("버전 기록").selectOption("1");
    await click(p, "이 버전 복원");
    await p.getByLabel("버전 기록").selectOption("3");
    await p.reload();
    await click(p, "Keep");
    await click(p, "문서 보기");
    assert.equal(await p.getByLabel("버전 기록").inputValue(), "3");
    assert.deepEqual(
      db
        .prepare(
          "SELECT text FROM document_versions WHERE owner_id=? AND conversation_id='Keep' ORDER BY version",
        )
        .all(owner)
        .map((r) => r.text),
      ["original", "edited", "original"],
    );
  });
  await run(10, async ({ p }) => {
    for (const name of ["Keep", "Drop", "새 대화"]) {
      await click(p, name);
      await field(p).fill(name);
    }
    for (const name of ["Keep", "Drop", "새 대화"]) {
      await click(p, name);
      assert.equal(await field(p).inputValue(), name);
    }
    await p.reload();
    await click(p, "Keep");
    assert.equal(await field(p).inputValue(), "");
  });
  async function failed(p, text) {
    await field(p).fill(text);
    await click(p, "보내기");
    await visible(p, "원문 다시 보내기");
  }
  await run(11, async ({ p }) => {
    await p.route("**/api/chat", (r) => r.abort());
    await failed(p, "Original");
    await field(p).fill("Changed");
    await click(p, "Keep");
    await click(p, "Original");
    assert.equal(await field(p).inputValue(), "Changed");
  });
  await run(12, async ({ p, owner }) => {
    await remove(p, "Keep", false);
    await visible(p, "Keep");
    await remove(p, "Keep");
    await p.reload();
    await visible(p, "Drop");
    for (const table of ["messages", "document_versions"])
      assert.ok(
        !db
          .prepare(
            "SELECT 1 FROM " +
              table +
              " WHERE owner_id=? AND conversation_id='Keep'",
          )
          .get(owner),
      );
  });
  await run(13, async ({ p }) => {
    await click(p, "선택");
    await p.getByLabel("전체 선택").check();
    await p.getByLabel("Keep", { exact: true }).uncheck();
    p.once("dialog", (d) => d.accept());
    await click(p, "2개 대화 삭제");
    await visible(p, "Keep");
    await p.reload();
    await visible(p, "Keep");
    assert.equal(await p.locator("nav li").count(), 1);
  });
  await run(14, async ({ p }) => {
    await p.route("**/api/chat", (r) => r.abort());
    await failed(p, "Single");
    await remove(p, "Single");
    await failed(p, "Mixed");
    await click(p, "선택");
    for (const name of ["Mixed", "Drop"])
      await p.getByLabel(name, { exact: true }).check();
    p.once("dialog", (d) => d.accept());
    await click(p, "2개 대화 삭제");
    await visible(p, "Keep");
    await p.reload();
    await visible(p, "Keep");
    assert.equal(await btn(p, "Drop").count(), 0);
  });
  await run(15, async ({ p, c }) => {
    const q = await page(c);
    await field(p).fill("unsent");
    await remove(q, "Drop");
    await focus(p);
    await gone(p, "Drop");
    assert.equal(await field(p).inputValue(), "unsent");
    await edit(p);
    await remove(q, "Other");
    await focus(p);
    await gone(p, "Other");
    assert.equal(await p.getByLabel("Markdown 원문").inputValue(), "edited");
  });
  await run(16, async ({ p, c }) => {
    const q = await page(c);
    await click(p, "Keep");
    await field(p).fill("discard");
    await remove(q, "Keep");
    await focus(p);
    await gone(p, "Keep");
    assert.equal(await field(p).inputValue(), "");
    await p.reload();
    await visible(p, "Drop");
    assert.equal(await btn(p, "Keep").count(), 0);
  });
  await run(17, async ({ p, c, owner }) => {
    p.once("dialog", (d) => d.dismiss());
    await click(p, chosen);
    await visible(p, "Keep");
    p.once("dialog", (d) => d.accept());
    await click(p, chosen);
    await visible(p, agree);
    empty(owner);
    assert.ok(!(await current(c)));
    await consent(p);
    assert.equal(await btn(p, "Keep").count(), 0);
  });
  await run(18, async ({ p, c }) => {
    await edit(p);
    const q = await page(c);
    q.once("dialog", (d) => d.accept());
    await click(q, chosen);
    await visible(q, agree);
    await visible(p, agree);
    assert.equal(await p.getByLabel("Markdown 원문").count(), 0);
  });
}

async function outage({ p, c, owner }, mode) {
  const q = await page(c);
  await visible(q, "Keep");
  const ops = [],
    alerts = [];
  p.on("dialog", async (d) => {
    if (d.type() === "alert") alerts.push(d.message());
    await d.accept();
  });
  await p.route("**/api/conversations", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const op = req.postDataJSON().operation;
    ops.push(op);
    if (op === "checkConsent" && mode !== "both") return route.continue();
    if (op === "revokeConsent" && mode !== "blocked") {
      // Node fetch keeps Set-Cookie out of the browser even after the DB commit.
      const response = await fetch(req.url(), {
        method: "POST",
        headers: await req.allHeaders(),
        body: req.postData(),
      });
      await response.text();
    }
    await route.abort();
  });
  await click(p, chosen);
  if (mode === "lost") {
    await visible(p, agree);
    await visible(q, agree);
    assert.ok(!(await current(c)));
    empty(owner);
  } else {
    for (let i = 0; i < 60 && !alerts.length; i++) await sleep(50);
    if (mode === "blocked") {
      assert.match(alerts[0], /아직 유지/);
      await visible(p, "Keep");
      assert.ok((await current(c)).value === owner);
    } else {
      empty(owner);
      assert.ok(
        !(await btn(p, "Keep").isVisible()) &&
          !(await btn(q, "Keep").isVisible()),
        "철회 결과 미확인 중 이전 대화 노출",
      );
    }
  }
  assert.deepEqual(ops, ["revokeConsent", "checkConsent"]);
}

async function cleanup() {
  // 18:00 UTC = 03:00 KST. Exercise both the live timer and startup catch-up.
  const boundary = Date.UTC(2035, 0, 1, 18);
  function fixtures(prefix) {
    for (const type of ["temporary", "guest"]) {
      const owner = prefix + type;
      db.prepare("INSERT INTO users VALUES(?,?,?,?,?,NULL)").run(
        owner,
        type,
        boundary - day,
        boundary - day,
        boundary,
      );
      if (type === "temporary")
        db.prepare("INSERT INTO temporary_sessions VALUES(?,?,?)").run(
          owner,
          "test",
          boundary - day,
        );
      seed(owner);
    }
  }
  fixtures("timer");
  db.prepare("INSERT INTO users VALUES('valid','guest',1,1,?,NULL)").run(
    boundary + day,
  );
  seed("valid");
  await start(boundary - 4000);
  // An anonymous GET does not initialize SQLite.
  async function openDB() {
    await fetch(url + "/api/conversations", {
      headers: { cookie: cookie + "=00000000-0000-0000-0000-000000000000" },
    });
  }
  await openDB();
  assert.ok(
    db.prepare("SELECT 1 FROM users WHERE owner_id='timerguest'").get(),
  );
  for (
    let i = 0;
    i < 70 &&
    db.prepare("SELECT 1 FROM users WHERE owner_id='timerguest'").get();
    i++
  )
    await sleep(100);
  empty("timerguest");
  empty("timertemporary");
  await stop();
  fixtures("restart");
  await start(boundary + 1000);
  await openDB();
  empty("restartguest");
  empty("restarttemporary");
  for (const table of tables.filter((t) => t !== "temporary_sessions"))
    assert.ok(
      db.prepare("SELECT 1 FROM " + table + " WHERE owner_id='valid'").get(),
    );
}

async function advanced() {
  await run(19, (x) => outage(x, "blocked"));
  await run(20, (x) => outage(x, "lost"));
  await run(
    21,
    async ({ p }) => {
      const response = p.waitForResponse(
        (r) => !!r.request().headers()["x-temporary-chat"],
      );
      await click(p, temporary);
      const token = (await response).request().headers()["x-temporary-chat"];
      await send(p, "Expired");
      const owner = "temporary:" + token;
      db.prepare(
        "UPDATE temporary_sessions SET last_activity=? WHERE owner_id=?",
      ).run(Date.now() - day, owner);
      const original = db
        .prepare("SELECT session_key FROM temporary_sessions WHERE owner_id=?")
        .get(owner);
      await focus(p);
      await visible(p, agree);
      // The first GET after expiry can allocate a new empty session for the same token.
      const replacement = db
        .prepare("SELECT session_key FROM temporary_sessions WHERE owner_id=?")
        .get(owner);
      assert.ok(
        !replacement || replacement.session_key !== original.session_key,
      );
      for (const table of ["conversations", "messages", "document_versions"])
        assert.ok(
          !db
            .prepare("SELECT 1 FROM " + table + " WHERE owner_id=?")
            .get(owner),
        );
    },
    { fresh: true },
  );
  await run(23, async ({ p, c, owner }) => {
    const q = await page(c);
    await visible(q, "Keep");
    const ready = Promise.withResolvers(),
      release = Promise.withResolvers();
    await p.route(
      "**/api/conversations",
      async (route) => {
        const req = route.request();
        const res = await fetch(req.url(), { headers: await req.allHeaders() });
        const body = await res.text();
        ready.resolve();
        await release.promise;
        await route.fulfill({ headers: Object.fromEntries(res.headers), body });
      },
      { times: 1 },
    );
    const delivered = p.waitForResponse((r) =>
      r.url().endsWith("/api/conversations"),
    );
    await focus(p);
    try {
      await ready.promise;
      await c.clearCookies();
      await q.reload();
      await consent(q);
      assert.ok((await current(c)).value !== owner);
    } finally {
      release.resolve();
    }
    await (await delivered).finished();
    await q.reload();
    await visible(q, chosen);
    assert.ok(
      (await current(c)).value !== owner && !(await btn(q, "Keep").isVisible()),
      "지연된 응답이 이전 쿠키를 복원함",
    );
  });
  await run(24, (x) => outage(x, "both"));
  await run(25, async ({ p, c }) => {
    await edit(p);
    await c.clearCookies();
    await focus(p);
    await visible(p, agree);
    assert.equal(await p.getByLabel("Markdown 원문").count(), 0);
  });
  await run(26, async ({ p, c, owner }) => {
    db.prepare("UPDATE users SET expires_at=0 WHERE owner_id=?").run(owner);
    await focus(p);
    await visible(p, agree);
    await consent(p);
    assert.ok((await current(c)).value !== owner);
  });
  await run(27, async ({ p, c }) => {
    const q = await page(c);
    await edit(p);
    await edit(q);
    await click(p, "저장");
    await visible(p, "편집");
    await q.getByLabel("Markdown 원문").fill("conflict");
    await click(q, "저장");
    await q
      .getByRole("status")
      .filter({ hasText: /변경|최신/ })
      .waitFor();
    assert.equal(await q.getByLabel("Markdown 원문").inputValue(), "conflict");
  });
  await run(28, async ({ p }) => {
    await edit(p);
    p.once("dialog", (d) => d.dismiss());
    await click(p, "Drop");
    assert.equal(await p.getByLabel("Markdown 원문").inputValue(), "edited");
  });
  await run(29, async ({ p, c }) => {
    await field(p).fill("private draft");
    const q = await page(c);
    await visible(q, "Keep");
    assert.equal(await field(q).inputValue(), "");
    assert.equal(
      await p.evaluate(() =>
        JSON.stringify(localStorage).includes("private draft"),
      ),
      false,
    );
  });
  await run(30, async ({ p }) => {
    await p.route("**/api/conversations", (r) =>
      r.request().method() === "DELETE" ? r.abort() : r.continue(),
    );
    const alert = Promise.withResolvers();
    p.on("dialog", async (d) => {
      if (d.type() === "alert") alert.resolve();
      await d.accept();
    });
    await btn(p, "Keep").hover();
    await click(p, "Keep 메뉴");
    await click(p, "삭제");
    await alert.promise;
    await p.reload();
    await visible(p, "Keep");
  });
  await run(31, async ({ p, c }) => {
    const q = await page(c);
    await visible(q, "Keep");
    await c.clearCookies();
    await q.reload();
    await consent(q);
    await focus(p);
    await gone(p, "Keep");
    await visible(p, chosen);
    assert.equal(await btn(p, "Drop").count(), 0);
  });
  await run(32, async ({ p, c }) => {
    const q = await page(c);
    await visible(q, "Keep");
    await q.setViewportSize({ width: 390, height: 844 });
    await field(q).fill("mobile");
    p.once("dialog", (d) => d.accept());
    await click(p, chosen);
    await click(q, agree);
    await gone(q, agree);
    await field(q).waitFor();
    assert.equal(await field(q).inputValue(), "");
  });
  await run(33, async ({ p, c }) => {
    const api = c.request;
    const endpoint = url + "/api/conversations";
    const key = (await (await api.get(endpoint)).json()).sessionKey;
    await remove(p, "Drop");
    const stale = await api.delete(endpoint, {
      headers: { "X-Chat-Session": key },
      data: { conversationIds: ["Keep"] },
    });
    assert.equal(stale.status(), 412);
    await p.reload();
    await visible(p, "Keep");
  });
  await run(34, async ({ c }) => {
    const api = c.request;
    const endpoint = url + "/api/conversations";
    const key = (await (await api.get(endpoint)).json()).sessionKey;
    const res = await api.delete(endpoint, {
      headers: { "X-Chat-Session": key },
      data: { conversationIds: ["Keep", "Missing"] },
    });
    assert.equal(res.status(), 404);
    const after = await (await api.get(endpoint)).json();
    assert.ok(after.sessionKey === key && after.conversations.length === 3);
  });
  await run(35, async ({ p }) => {
    await edit(p);
    await p.route("**/api/conversations", (r) =>
      r.request().method() === "POST" ? r.abort() : r.continue(),
    );
    await click(p, "저장");
    await p.getByRole("status").filter({ hasText: /저장/ }).waitFor();
    assert.equal(await p.getByLabel("Markdown 원문").inputValue(), "edited");
  });
  await run(36, async ({ p, c }) => {
    const q = await page(c);
    await visible(q, "Keep");
    await field(p).fill("A");
    await click(q, "선택");
    await q.getByLabel("전체 선택").check();
    q.once("dialog", (d) => d.accept());
    await click(q, "3개 대화 삭제");
    await gone(q, "3개 대화 삭제");
    await focus(p);
    await gone(p, "Keep");
    assert.equal(await p.locator("nav li").count(), 0);
    assert.equal(await field(p).inputValue(), "A");
  });
  // Last because this test restarts the server with a different clock.
  await run(22, cleanup, { fresh: true });
}

try {
  await listen(agent);
  await start();
  browser = await chromium.launch(
    process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: "chrome" },
  );
  db = new DatabaseSync(path);
  await basic();
  await advanced();
  const report = {
    format: "gov-agent-auto-v1",
    date: new Date().toISOString(),
    results,
  };
  await writeFile("tc/results.json", JSON.stringify(report, null, 2) + "\n");
  console.log("Report: tc/results.json");
} finally {
  await browser?.close();
  db?.close();
  await stop();
  agent.close();
  agent.closeAllConnections();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
