import { DatabaseSync } from "node:sqlite";

const path = process.argv[2] || process.env.CHAT_DB_PATH?.trim() || "data/chat.sqlite3";
const db = new DatabaseSync(path, { readOnly: true });
try {
  const columns = db.prepare("PRAGMA table_info(user_requests)").all();
  // The application migrates older databases on first use. Keep this command read-only.
  const status = columns.some(column => column.name === "status") ? "status" : "'접수'";
  const rows = columns.length ? db.prepare(`
    SELECT id, datetime(created_at, '+9 hours') AS created_kst, category, content, ${status} AS status
    FROM user_requests ORDER BY id DESC LIMIT 50
  `).all() : [];
  console.log(`${path} · 최근 요청 ${rows.length}건 (한국 시간)`);
  for (const row of rows) {
    console.log(`\n#${row.id}  ${row.created_kst}  ${row.category}  [${row.status}]`);
    console.log(JSON.stringify(row.content));
  }
} finally {
  db.close();
}
