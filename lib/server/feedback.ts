import "server-only";
import type { FeedbackStatus } from "../feedback-contract";
import { getDatabase, transaction } from "./database";
import { takeFeedbackSlot } from "./feedback-limits";

export function saveUserFeedback(category: string, content: string, key: string, client: string | null) {
  return transaction(db => {
    const previous = db.prepare(`
      SELECT id FROM feedback WHERE submission_key = ? AND category = ? AND content = ?
    `).get(key, category, content);
    if (previous) return String(previous.id);
    if (!takeFeedbackSlot(db, "submit", client)) return null;
    const saved = db.prepare(`
      INSERT INTO feedback (category, content, submission_key) VALUES (?, ?, ?)
    `).run(category, content, key);
    return String(saved.lastInsertRowid);
  });
}

type FeedbackRow = {
  id: number;
  category: string;
  content: string;
  createdAt: string;
  statusChangedAt: string | null;
  status: FeedbackStatus;
};

const pageSize = 20;

export function listUserFeedback(cursor?: { direction: "older" | "newer"; id: number }) {
  const newer = cursor?.direction === "newer";
  const range = !cursor ? "" : newer ? "WHERE id > ?" : "WHERE id < ?";
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT id, category, json_quote(content) AS content, datetime(created_at, '+9 hours') AS createdAt,
      status, datetime(status_changed_at, '+9 hours') AS statusChangedAt
    FROM feedback ${range} ORDER BY id ${newer ? "ASC" : "DESC"} LIMIT ?
  `).all(...(cursor ? [cursor.id, pageSize] : [pageSize])) as FeedbackRow[];
  if (newer) rows.reverse();
  // SQLite text reads in Node truncate legacy content at NUL. Decode after reading.
  const feedback = rows.map(row => ({
    ...row, content: (JSON.parse(row.content) as string).replaceAll("\0", "�"),
  }));
  const first = rows[0]?.id;
  const last = rows.at(-1)?.id;
  return {
    feedback,
    newerThan: first && db.prepare("SELECT 1 FROM feedback WHERE id > ? LIMIT 1").get(first) ? first : null,
    olderThan: last && db.prepare("SELECT 1 FROM feedback WHERE id < ? LIMIT 1").get(last) ? last : null,
  };
}

export function changeFeedbackStatus(id: number, previous: FeedbackStatus, status: FeedbackStatus) {
  return getDatabase().prepare(
    "UPDATE feedback SET status = ?, status_changed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?",
  ).run(status, id, previous).changes === 1;
}
