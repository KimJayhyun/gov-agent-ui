import "server-only";
import type { RequestStatus } from "../request-contract";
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

type RequestRow = {
  id: number;
  category: string;
  content: string;
  createdAt: string;
  status: RequestStatus;
};

export const pageSize = 20;

export function listUserRequests(page: number) {
  const rows = getDatabase().prepare(`
    SELECT id, category, content, datetime(created_at, '+9 hours') AS createdAt, status
    FROM user_requests ORDER BY id DESC LIMIT ? OFFSET ?
  `).all(pageSize + 1, (page - 1) * pageSize) as RequestRow[];
  return { requests: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}

export function changeRequestStatus(id: number, previous: RequestStatus, status: RequestStatus) {
  return getDatabase().prepare(
    "UPDATE user_requests SET status = ? WHERE id = ? AND status = ?",
  ).run(status, id, previous).changes === 1;
}
