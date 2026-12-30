import { DatabaseSync } from "node:sqlite";

const path = process.argv[2] || process.env.CHAT_DB_PATH?.trim() || "data/chat.sqlite3";
const db = new DatabaseSync(path, { readOnly: true });
try {
  const rows = db.prepare(`
    SELECT id, datetime(created_at, '+9 hours') AS created_kst, category, content
    FROM user_requests ORDER BY id DESC LIMIT 50
  `).all();
  console.log(`${path} · 최근 요청 ${rows.length}건 (한국 시간)`);
  for (const row of rows) {
    console.log(`\n#${row.id}  ${row.created_kst}  ${row.category}`);
    console.log(JSON.stringify(row.content));
  }
} finally {
  db.close();
}
