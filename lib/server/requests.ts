import "server-only";
import { getDatabase } from "./database";

export function saveUserRequest(category: string, content: string, key: string) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO user_requests (category, content, submission_key) VALUES (?, ?, ?)
    ON CONFLICT(submission_key) DO NOTHING
  `).run(category, content, key);
  const row = db.prepare(`
    SELECT id FROM user_requests WHERE submission_key = ? AND category = ? AND content = ?
  `).get(key, category, content);
  if (!row) throw new Error("Request submission key conflict");
  return String(row.id);
}
