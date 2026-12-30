import "server-only";
import type { FeedbackStatus } from "../feedback-contract";
import { getDatabase } from "./database";

export function saveUserFeedback(category: string, content: string, key: string) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO feedback (category, content, submission_key) VALUES (?, ?, ?)
    ON CONFLICT(submission_key) DO NOTHING
  `).run(category, content, key);
  const row = db.prepare(`
    SELECT id FROM feedback WHERE submission_key = ? AND category = ? AND content = ?
  `).get(key, category, content);
  if (!row) throw new Error("Feedback submission key conflict");
  return String(row.id);
}

type FeedbackRow = {
  id: number;
  category: string;
  content: string;
  createdAt: string;
  statusChangedAt: string | null;
  status: FeedbackStatus;
};

export const pageSize = 20;

export function listUserFeedback(page: number) {
  const rows = getDatabase().prepare(`
    SELECT id, category, json_quote(content) AS content, datetime(created_at, '+9 hours') AS createdAt,
      status, datetime(status_changed_at, '+9 hours') AS statusChangedAt
    FROM feedback ORDER BY id DESC LIMIT ? OFFSET ?
  `).all(pageSize + 1, (page - 1) * pageSize) as FeedbackRow[];
  // SQLite text reads in Node truncate legacy content at NUL. Decode after reading.
  const feedback = rows.slice(0, pageSize).map(row => ({
    ...row, content: (JSON.parse(row.content) as string).replaceAll("\0", "�"),
  }));
  return { feedback, hasNext: rows.length > pageSize };
}

export function changeFeedbackStatus(id: number, previous: FeedbackStatus, status: FeedbackStatus) {
  return getDatabase().prepare(
    "UPDATE feedback SET status = ?, status_changed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?",
  ).run(status, id, previous).changes === 1;
}
