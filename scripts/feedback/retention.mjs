import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";

const { values: { db: path, days, apply } } = parseArgs({
  options: {
    db: { type: "string" },
    days: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
if (!path || !existsSync(path) || !/^[1-9]\d*$/.test(days ?? "") || !Number.isSafeInteger(Number(days))) {
  throw Error("기존 SQLite 파일과 양의 정수 일수를 지정하세요. --db 경로 --days 일수 [--apply]");
}

const db = new DatabaseSync(path, { readOnly: !apply });
try {
  // Never infer a completion date for receipts created before change tracking.
  const expired = "status = 'completed' AND datetime(status_changed_at) <= datetime('now', ?)";
  const offset = `-${days} days`;
  const count = apply
    ? db.prepare(`DELETE FROM feedback WHERE ${expired}`).run(offset).changes
    : db.prepare(`SELECT COUNT(*) AS n FROM feedback WHERE ${expired}`).get(offset).n;
  console.log(`${path} · 완료 후 ${days}일 경과 · ${apply ? "삭제" : "삭제 대상 (미리보기)"} ${count}건`);
} finally {
  db.close();
}
