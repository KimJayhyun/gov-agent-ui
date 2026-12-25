import { clabiMessageParts } from "../lib/current-document.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readEvents } from "../lib/chat-stream.ts";
import { applyArtifact, readReactReply } from "../lib/react-response.ts";

test("read SSE across UTF-8, CRLF and frame boundaries, ignoring pings", async () => {
  const bytes = new TextEncoder().encode(
    ': ping\r\n\r\ndata: {"text":\r\ndata: "주간보고"}\r\n\r\ndata: {"type":"done"}\n\n',
  );
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.deepEqual(await Array.fromAsync(readEvents(stream)), [{ text: "주간보고" }, { type: "done" }]);
});

test("append per artifact and replace with the final snapshot", () => {
  const documents = new Map();
  function update(artifactId, text, append, lastChunk = false) {
    applyArtifact(documents, { type: "artifactUpdate", artifactId, text, append, lastChunk });
  }
  update("a", "금주", true);
  update("b", "차주 계획", false, true);
  update("a", " 실적", true);
  assert.equal(documents.get("a"), "금주 실적");
  update("a", "금주 실적", false, true);
  assert.deepEqual([...documents.values()], ["금주 실적", "차주 계획"]);
});

const artifact = { artifactId: "weekly_report", parts: [{ kind: "text", text: "# 보고서" }] };
const task = { kind: "task", id: "t", contextId: "c", status: { state: "completed" }, artifacts: [artifact] };
const rpc = result => ({ jsonrpc: "2.0", id: "request", result });

test("CLABI completed JSON task opens a document without duplicating Markdown in history", async () => {
  for (const result of [task, { task }]) {
    const events = [];
    const reply = await readReactReply([rpc(result)], "request", event => events.push(event));
    assert.equal(reply.status, "completed");
    assert.equal(reply.text, "문서를 작성했습니다.");
    assert.equal(reply.documents.get(artifact.artifactId), "# 보고서");
    assert.deepEqual(events[0], {
      type: "artifactUpdate", artifactId: "weekly_report", text: "# 보고서", append: false, lastChunk: true,
    });
  }
});

test("CLABI single artifact with append and lastChunk preserves a separate chat reply", async () => {
  const result = [
    rpc({ kind: "artifact-update", artifact, append: true, lastChunk: true }),
    rpc({ kind: "status-update", taskId: "t", contextId: "c",
      status: { state: "completed", message: { role: "agent", parts: [{ text: "검토해 주세요." }] } } }),
  ];
  const response = new Response(result.map(item => `data: ${JSON.stringify(item)}\r\n\r\n`).join(""));
  const events = [];
  const reply = await readReactReply(readEvents(response.body), "request", event => events.push(event));
  assert.equal(reply.text, "검토해 주세요.");
  assert.equal(events.filter(event => event.type === "artifactUpdate").length, 1);
  assert.equal(events[0].text, "# 보고서");
});

test("completed task replaces streamed text, and lastChunk alone does not mean success", async () => {
  const first = rpc({ kind: "artifact-update", artifact, append: true, lastChunk: true });
  const documents = new Map();
  await readReactReply([first, rpc(task)], "request", event => {
    if (event.type === "artifactUpdate") applyArtifact(documents, event);
  });
  assert.equal(documents.get("weekly_report"), "# 보고서");
  await assert.rejects(readReactReply([first], "request"), /Incomplete/);
  await assert.rejects(readReactReply([first, rpc({ kind: "status-update", status: { state: "failed" } })], "request"), /failed/);
});

test("create keeps the current document intact, revise uses the selected ID, missing action uses the returned ID", async () => {
  async function receive(action, key, target = "selected") {
    const item = { ...artifact, artifactId: key, metadata: { document_action: action } };
    const updates = [];
    const result = await readReactReply([rpc({ ...task, artifacts: [item] })], "request",
      event => updates.push(event), target, ["selected"]);
    const id = [...result.documents.keys()][0];
    assert.equal(updates[0].artifactId, id);
    return id;
  }
  assert.notEqual(await receive("create", "selected"), "selected");
  assert.equal(await receive("revise", "temporary"), "selected");
  assert.equal(await receive(undefined, "other"), "other");
  await assert.rejects(receive("revise", "temporary", null), /No current/);
});

test("tool errors never become document versions", async () => {
  for (const item of [
    { ...artifact, metadata: { status: "failed" } },
    { ...artifact, parts: [{ text: "[EDIT] 편집할 문서를 찾을 수 없습니다." }] },
  ]) {
    await assert.rejects(readReactReply([rpc({ ...task, artifacts: [item] })], "request"), /failed|Invalid document/);
  }
});

test("plain messages have no document, attached messages include exact saved Markdown", () => {
  assert.deepEqual(clabiMessageParts("안녕"), [{ kind: "text", text: "안녕" }]);
  const text = '# 제목\n\n"인용"';
  const [part] = clabiMessageParts("수정", { artifactId: "a", version: 2, text });
  assert.deepEqual(JSON.parse(part.text.split("\n").at(-1)), { document_id: "a", content: text });
});
