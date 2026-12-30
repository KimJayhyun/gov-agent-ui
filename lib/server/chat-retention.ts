import "server-only";
import type { DatabaseSync } from "node:sqlite";

export const temporaryLifetime = 24 * 60 * 60 * 1000;

export function latestCleanupTime(now: number) {
  // 03:00 KST is 18:00 UTC on the previous calendar day.
  const scheduled = new Date(now).setUTCHours(18, 0, 0, 0);
  return scheduled <= now ? scheduled : scheduled - 86_400_000;
}

export function scheduleCleanup(cleanup: (cutoff: number) => void) {
  const now = Date.now();
  const next = latestCleanupTime(now) + 86_400_000;
  setTimeout(() => {
    try {
      cleanup(latestCleanupTime(Date.now()));
    } catch (error) {
      console.error("Could not clean up expired chats", error);
    } finally {
      scheduleCleanup(cleanup);
    }
  }, next - now).unref();
}

export function purgeExpired(db: DatabaseSync, now: number, owner?: string) {
  const cutoff = now - temporaryLifetime;
  const expired = owner
    ? db
        .prepare(
          "SELECT owner_id FROM temporary_sessions WHERE owner_id = ? AND last_activity <= ?",
        )
        .all(owner, cutoff)
    : db
        .prepare(
          `SELECT owner_id FROM temporary_sessions WHERE last_activity <= ?
           UNION ALL
           SELECT owner_id FROM users WHERE type = 'guest' AND expires_at <= ?`,
        )
        .all(cutoff, now);
  deleteOwners(db, expired.map(row => String(row.owner_id)));
}

export function deleteOwners(db: DatabaseSync, owners: string[]) {
  if (!owners.length) return;
  const deletes = [
    "document_versions",
    "messages",
    "conversations",
    "temporary_sessions",
    "users",
  ].map((table) => db.prepare(`DELETE FROM ${table} WHERE owner_id = ?`));
  for (const owner of owners) {
    for (const statement of deletes) statement.run(owner);
  }
}
