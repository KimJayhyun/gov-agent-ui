import assert from "node:assert/strict";
import test from "node:test";
import { isRequestStatus, parseRequest, requestLimit } from "../lib/request-contract.ts";

test("only known request statuses are accepted from the admin form", () => {
  for (const status of ["접수", "처리 중", "완료"]) assert.ok(isRequestStatus(status));
  for (const status of [null, "", "삭제", "완료 ", ["접수"]]) assert.equal(isRequestStatus(status), false);
});

function parse(category, content) {
  const form = new FormData();
  form.set("category", category);
  form.set("content", content);
  return parseRequest(form);
}

test("request validation rejects unexpected categories, blank text and oversized submissions", () => {
  assert.ok(parse("unknown", "내용").error);
  assert.ok(parse("기타", " \t\n").error);
  assert.ok(parse("오류 신고", "가".repeat(requestLimit + 1)).error);
});

test("request validation applies the browser length limit after normalizing line endings", () => {
  const prefix = "가".repeat(requestLimit - 2);
  assert.deepEqual(parse("기능 제안", ` ${prefix}\r\n끝 `), {
    category: "기능 제안", content: `${prefix}\n끝`,
  });
});
