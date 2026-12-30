import type { DatabaseSync } from "node:sqlite";

// Called inside the database initialization transaction.
export function ensureFeedbackSchema(db: DatabaseSync) {
  const legacy = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'user_requests'").get();
  if (legacy) {
    db.exec(`
      ALTER TABLE user_requests RENAME TO feedback;
      DROP INDEX IF EXISTS requests_by_key;
    `);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      submission_key TEXT,
      status TEXT NOT NULL DEFAULT '접수'
    ) STRICT;
  `);
  const columns = db.prepare("PRAGMA table_info(feedback)").all();
  if (!columns.some(({ name }) => name === "submission_key")) {
    db.exec("ALTER TABLE feedback ADD COLUMN submission_key TEXT");
  }
  if (!columns.some(({ name }) => name === "status")) {
    db.exec("ALTER TABLE feedback ADD COLUMN status TEXT NOT NULL DEFAULT '접수'");
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS feedback_by_key ON feedback(submission_key)");
}
