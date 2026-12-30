// Run against a production build with a disposable database and password.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import { ensureFeedbackSchema } from "../../lib/feedback/server/schema.ts";

test("feedback submission and admin workflow", { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "gov-feedback-"));
  const path = join(dir, "feedback.sqlite");
  const password = randomUUID();
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const base = "http://127.0.0.1:" + port;
  const ui = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port),
  ], {
    env: { ...process.env, CHAT_DB_PATH: path, FEEDBACK_ADMIN_PASSWORD: password },
    stdio: "inherit", windowsHide: true,
  });
  let browser, db;
  t.after(async () => {
    await browser?.close();
    db?.close();
    if (ui.exitCode === null && !ui.signalCode) {
      const stopped = once(ui, "exit");
      ui.kill();
      await stopped;
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + "/feedback").then(r => r.ok, () => false)) break;
    if (i === 99 || ui.exitCode !== null) throw Error("Feedback test server failed to start");
    await sleep(100);
  }
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" });
  db = new DatabaseSync(path);
  ensureFeedbackSchema(db);
  let context, page, admin, row;
  t.beforeEach(async () => {
    db.exec("DELETE FROM feedback; DELETE FROM feedback_attempts;");
    context = await browser.newContext({ baseURL: base });
    context.setDefaultTimeout(5000);
    page = await context.newPage();
    admin = await context.newPage();
    row = admin.locator("article").first();
  });
  t.afterEach(async () => { await context.close(); });
  const seed = content => db.prepare("INSERT INTO feedback(category, content) VALUES ('기타', ?)").run(content);
  const loseResponse = async route => {
    await route.fetch();
    await route.abort();
  };
  const login = async value => {
    await admin.fill("input[name=password]", value);
    await admin.click("form button");
  };
  const openList = async () => {
    await admin.goto("/admin/feedback");
    await login(password);
    await row.waitFor();
  };
  const change = async status => {
    await row.locator("select").selectOption({ label: status });
    await row.locator("button").click();
  };

  await t.test("submission is stored once and returns a receipt", async () => {
    await page.goto("/requests");
    assert.equal(page.url(), base + "/feedback");
    await page.fill("#content", "  ");
    assert.ok(await page.locator("form button").isDisabled());
    await page.getByLabel("오류 신고").check();
    await page.fill("#content", "  첫 줄\n둘째 줄  ");
    await page.click("form button");
    await page.locator("div[role=status]").waitFor();
    const rows = db.prepare("SELECT id, category, content, status FROM feedback").all();
    assert.equal(rows.length, 1);
    await page.getByText("#" + rows[0].id, { exact: true }).waitFor();
    assert.deepEqual(rows.map(({ category, content, status }) => ({ category, content, status })), [
      { category: "오류 신고", content: "첫 줄\n둘째 줄", status: "received" },
    ]);
  });

  await t.test("admin login, update, stale write, logout and expired session", async () => {
    const { lastInsertRowid } = seed("상태 변경");
    await admin.goto("/admin/requests");
    assert.equal(admin.url(), base + "/admin/feedback");
    assert.equal(await admin.locator("article").count(), 0);
    await login("wrong");
    await admin.locator("form [role=alert]").waitFor();
    await login(password);
    await row.waitFor();
    const stale = await context.newPage();
    await stale.goto("/admin/feedback");
    await change("처리 중");
    await row.locator('[data-status="processing"]').waitFor();
    const changed = db.prepare("SELECT datetime(status_changed_at, '+9 hours') AS time FROM feedback WHERE id=?").get(lastInsertRowid);
    assert.ok(changed.time);
    assert.ok((await row.locator("small").innerText()).includes("마지막 상태 변경 " + changed.time));
    await stale.locator("select").selectOption({ label: "완료" });
    await stale.locator("article button").click();
    await stale.getByText(/이미 변경/).waitFor();
    await admin.getByRole("button", { name: "로그아웃" }).click();
    await admin.locator("[name=password]").waitFor();
    await stale.locator("article button").click();
    await stale.getByText(/로그인이 만료/).waitFor();
    await stale.close();
    await login(password);
    await row.locator('[data-status="processing"]').waitFor();
  });

  await t.test("lost update response preserves the list and allows reloading the saved status", async () => {
    seed("첫 줄\n둘째 줄");
    await openList();
    await admin.route("**/admin/feedback", loseResponse, { times: 1 });
    await change("완료");
    await row.getByText(/저장 결과를 확인하지/).waitFor();
    assert.equal(await row.locator("p").innerText(), "첫 줄\n둘째 줄");
    await row.getByRole("button", { name: "다시 조회" }).click();
    await row.locator('[data-status="completed"]').waitFor();
  });

  await t.test("retries reuse the receipt for equivalent content, but a new category is distinct", async () => {
    await page.goto("/feedback");
    await page.fill("#content", "재시도");
    for (const text of ["재시도", " 재시도 "]) {
      await page.fill("#content", text);
      await page.route("**/feedback", loseResponse, { times: 1 });
      await page.click("form button");
      await page.locator("form [role=alert]").waitFor();
      await page.locator("form button:enabled").waitFor();
      assert.equal(db.prepare("SELECT count(*) AS n FROM feedback WHERE content = '재시도'").get().n, 1);
    }
    await page.getByLabel("기타").check();
    await page.click("form button");
    await page.locator("div[role=status]").waitFor();
    assert.equal(db.prepare("SELECT count(*) AS n FROM feedback WHERE content = '재시도'").get().n, 2);
  });

  await t.test("NUL is rejected and legacy feedback remains readable", async () => {
    await page.goto("/feedback");
    await page.fill("#content", "앞\0뒤");
    await page.click("form button");
    await page.getByText(/표시할 수 없는/).waitFor();
    seed("앞\0뒤");
    await openList();
    assert.equal(await row.locator("p").innerText(), "앞�뒤");
  });

  await t.test("new arrivals do not duplicate receipts across pages", async () => {
    for (let i = 0; i < 40; i++) seed("의견 " + i);
    await openList();
    const ids = () => admin.locator("article strong").allTextContents();
    const first = await ids();
    assert.equal(first.length, 20);
    seed("새 의견");
    await admin.getByText("다음 →").click();
    await admin.waitForURL(/older=/);
    const second = await ids();
    assert.equal(new Set([...first, ...second]).size, 40);
    await admin.getByText("← 이전").click();
    await admin.waitForURL(/newer=/);
    assert.deepEqual(await ids(), first);
    await admin.getByText("최신 목록").click();
    await row.getByText("새 의견").waitFor();
  });

  await t.test("login throttling blocks new logins until the window expires", async () => {
    seed("로그인 제한");
    await admin.goto("/admin/feedback");
    const add = db.prepare("INSERT INTO feedback_attempts(operation, occurred_at) VALUES ('login',?)");
    for (let i = 0; i < 10; i++) add.run(Date.now());
    await login(password);
    await admin.getByText(/로그인 시도가 많습니다/).waitFor();
    db.exec("UPDATE feedback_attempts SET occurred_at = 0 WHERE operation='login'");
    await login(password);
    await row.waitFor();
  });

  await t.test("a full submission window allows retries and preserves blocked drafts", async () => {
    await page.goto("/feedback");
    await page.fill("#content", "마지막 접수");
    await page.route("**/feedback", loseResponse, { times: 1 });
    await page.click("form button");
    await page.locator("form [role=alert]").waitFor();
    const add = db.prepare("INSERT INTO feedback_attempts(operation, occurred_at) VALUES ('submit',?)");
    for (let i = 0; i < 60; i++) add.run(Date.now());
    await page.click("form button");
    await page.locator("div[role=status]").waitFor();
    assert.equal(db.prepare("SELECT COUNT(*) n FROM feedback WHERE content='마지막 접수'").get().n, 1);
    await page.goto("/feedback");
    await page.fill("#content", "입력 유지");
    await page.click("form button");
    await page.getByText(/접수가 많습니다/).waitFor();
    assert.equal(await page.inputValue("#content"), "입력 유지");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM feedback WHERE content='입력 유지'").get().n, 0);
    db.exec("UPDATE feedback_attempts SET occurred_at = 0 WHERE operation='submit'");
    await page.click("form button");
    await page.locator("div[role=status]").waitFor();
  });
});
