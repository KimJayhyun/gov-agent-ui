import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { ensureFeedbackSchema } from "../../lib/feedback/server/schema.ts";
import { takeFeedbackSlot } from "../../lib/feedback/server/rate-limit.ts";
import {
  feedbackLimit, isFeedbackStatus, isSubmissionKey, parseCursor, parseFeedback, parseStatusChange,
  prepareSubmission,
} from "../../lib/feedback/contract.ts";

test("feedback migration preserves records, status, submission keys and numbering across restarts", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE user_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT, content TEXT,
      created_at TEXT, submission_key TEXT, status TEXT DEFAULT '접수'
    );
    CREATE UNIQUE INDEX requests_by_key ON user_requests(submission_key);
    INSERT INTO user_requests VALUES (42, '기타', '의견', '2026-01-01', 'original', '완료');
  `);
  const original = db.prepare("SELECT * FROM user_requests").get();
  ensureFeedbackSchema(db);
  ensureFeedbackSchema(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM feedback_migrations").get().n, 4);
  assert.deepEqual({ ...db.prepare("SELECT * FROM feedback").get() }, {
    ...original, status: "completed", status_changed_at: null,
  });
  assert.equal(db.prepare("PRAGMA table_info(user_requests)").all().length, 0);
  const insert = db.prepare("INSERT INTO feedback(submission_key) VALUES (?)");
  assert.throws(() => insert.run("original"), /UNIQUE/);
  assert.equal(insert.run("new").lastInsertRowid, 43);
});

test("feedback migrations keep chat schema versions separate and roll back with initialization", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA user_version = 9; BEGIN IMMEDIATE");
  ensureFeedbackSchema(db);
  db.exec("ROLLBACK");
  assert.equal(db.prepare("PRAGMA table_info(feedback_migrations)").all().length, 0);
  ensureFeedbackSchema(db);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 9);
});

test("coexisting receipt tables stay intact when both contain the same ID", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE user_requests(id INTEGER PRIMARY KEY, content TEXT);
    CREATE TABLE feedback(id INTEGER PRIMARY KEY, content TEXT);
    INSERT INTO user_requests VALUES(1, 'legacy');
    INSERT INTO feedback VALUES(1, 'current');
  `);
  ensureFeedbackSchema(db);
  assert.equal(db.prepare("SELECT content FROM user_requests").get().content, "legacy");
  assert.equal(db.prepare("SELECT content FROM feedback").get().content, "current");
});

test("admin attempts are limited globally and by trusted client for a rolling minute", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  ensureFeedbackSchema(db);
  for (let i = 0; i < 5; i++) assert.ok(takeFeedbackSlot(db, "login", "a", 0));
  assert.equal(takeFeedbackSlot(db, "login", "a", 1), false);
  for (let i = 0; i < 5; i++) assert.ok(takeFeedbackSlot(db, "login", null, 10));
  assert.equal(takeFeedbackSlot(db, "login", "b", 59999), false);
  assert.ok(takeFeedbackSlot(db, "login", "a", 60000));
});

test("retention previews by default and only removes old, dated completions on explicit apply", t => {
  const dir = mkdtempSync(join(tmpdir(), "feedback-retention-"));
  const path = join(dir, "test.sqlite");
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  ensureFeedbackSchema(db);
  db.exec(`
    INSERT INTO feedback(category, content, status, status_changed_at) VALUES
      ('기타','old','completed',datetime('now','-31 days')),
      ('기타','recent','completed',datetime('now','-29 days')),
      ('기타','unknown','completed',NULL),
      ('기타','open','processing',datetime('now','-40 days')),
      ('기타','new','received',NULL);
  `);
  const run = (...args) => execFileSync(process.execPath, [
    "scripts/feedback/retention.mjs", "--db", path, "--days", "30", ...args,
  ], { encoding: "utf8", stdio: "pipe" });
  assert.match(run(), /미리보기.*1건/);
  assert.equal(db.prepare("SELECT count(*) n FROM feedback").get().n, 5);
  assert.match(run("--apply"), /삭제 1건/);
  assert.deepEqual(db.prepare("SELECT content FROM feedback ORDER BY id").all().map(r => r.content),
    ["recent", "unknown", "open", "new"]);
});

test("only known feedback statuses are accepted from the admin form", () => {
  for (const status of ["received", "processing", "completed"]) assert.ok(isFeedbackStatus(status));
  for (const status of [null, "", "삭제", "완료", "constructor", ["received"]]) assert.equal(isFeedbackStatus(status), false);
});

function parse(category, content) {
  const form = new FormData();
  form.set("category", category);
  form.set("content", content);
  return parseFeedback(form);
}

test("feedback validation rejects unexpected categories, blank text and oversized submissions", () => {
  assert.ok(parse("unknown", "내용").error);
  assert.ok(parse("기타", " \t\n").error);
  assert.ok(parse("기타", "앞\0뒤").error);
  assert.ok(parse("오류 신고", "가".repeat(feedbackLimit + 1)).error);
});

test("feedback validation applies the browser length limit after normalizing line endings", () => {
  const prefix = "가".repeat(feedbackLimit - 2);
  assert.deepEqual(parse("기능 제안", ` ${prefix}\r\n끝 `), {
    category: "기능 제안", content: `${prefix}\n끝`,
  });
});

test("one receipt key per normalized category and content", () => {
  const first = prepareSubmission(parse("기타", " 내용 "), null);
  assert.ok(isSubmissionKey(first.key));
  assert.equal(prepareSubmission(parse("기타", "내용"), first).key, first.key);
  assert.notEqual(prepareSubmission(parse("기타", "다른 내용"), first).key, first.key);
  assert.notEqual(prepareSubmission(parse("오류 신고", "내용"), first).key, first.key);
  for (const value of [null, "", "1-2-3", "1-2-3-4-5"]) assert.ok(!isSubmissionKey(value));
});

test("receipt numbers are validated consistently for pagination and status updates", () => {
  const form = new FormData();
  form.set("previous", "received");
  form.set("status", "processing");
  for (const id of ["0", "-1", "1.5", "1e2", "9007199254740992"]) {
    form.set("id", id);
    assert.ok(parseStatusChange(form).error);
    assert.equal(parseCursor({ older: id }), undefined);
  }
  form.set("id", "42");
  assert.deepEqual(parseStatusChange(form), { id: 42, previous: "received", status: "processing" });
  form.set("status", "received");
  assert.ok(parseStatusChange(form).error);
  assert.deepEqual(parseCursor({ newer: "42" }), { direction: "newer", id: 42 });
  assert.equal(parseCursor({ older: "42", newer: "99" }), undefined);
  assert.equal(parseCursor({ older: ["42", "99"] }), undefined);
});
