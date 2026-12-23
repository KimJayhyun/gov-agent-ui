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
