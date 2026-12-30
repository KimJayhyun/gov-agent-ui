import { DatabaseSync } from "node:sqlite";
import { feedbackLabels, isFeedbackStatus } from "../../lib/feedback/contract.ts";

const path = process.argv[2] || process.env.CHAT_DB_PATH?.trim() || "data/chat.sqlite3";
const db = new DatabaseSync(path, { readOnly: true });
try {
  // The application migrates older databases on first use. Keep this command read-only.
  const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='feedback'").get()
    ? "feedback" : "user_requests";
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  const status = columns.some(column => column.name === "status") ? "status" : "'접수'";
  const changed = columns.some(column => column.name === "status_changed_at") ? "status_changed_at" : "NULL";
  const rows = columns.length ? db.prepare(`
    SELECT id, datetime(created_at, '+9 hours') AS created_kst, category, json_quote(content) AS content,
      ${status} AS status, datetime(${changed}, '+9 hours') AS changed_kst
    FROM ${table} ORDER BY id DESC LIMIT 50
  `).all() : [];
  console.log(`${path} · 최근 의견 ${rows.length}건 (한국 시간)`);
  for (const row of rows) {
    const label = isFeedbackStatus(row.status) ? feedbackLabels[row.status] : row.status;
    console.log(`\n#${row.id}  ${row.created_kst}  ${row.category}  [${label}]`);
    if (row.changed_kst) console.log("마지막 상태 변경", row.changed_kst);
    console.log(row.content);
  }
} finally {
  db.close();
}
