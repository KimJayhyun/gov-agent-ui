import type { DatabaseSync } from "node:sqlite";

const limits = {
  login: { total: 10, client: 5 },
  submit: { total: 60, client: 5 },
};

// Check and record in the caller's write transaction. Do not extend a block on rejection.
export function takeFeedbackSlot(
  db: DatabaseSync, operation: keyof typeof limits, client: string | null, now = Date.now(),
) {
  db.prepare("DELETE FROM feedback_attempts WHERE occurred_at <= ?").run(now - 60_000);
  const counts = db.prepare(`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE client = ?) AS individual
    FROM feedback_attempts WHERE operation = ?
  `).get(client, operation)!;
  const limit = limits[operation];
  if (Number(counts.total) >= limit.total || Number(counts.individual) >= limit.client) return false;
  db.prepare("INSERT INTO feedback_attempts(operation, client, occurred_at) VALUES (?, ?, ?)")
    .run(operation, client, now);
  return true;
}
