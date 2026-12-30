import type { DatabaseSync } from "node:sqlite";

function createFeedback(db: DatabaseSync) {
  const legacy = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'user_requests'").get();
  const current = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'feedback'").get();
  if (legacy && current) {
    // A rollback can recreate user_requests with overlapping receipt numbers.
    console.warn("Both feedback and user_requests exist. Review legacy receipts before importing them.");
  } else if (legacy) {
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

// Append migrations in order. Chat and feedback share the same SQLite file,
// so PRAGMA user_version cannot track the feedback schema independently.
const migrations = [createFeedback];

// The caller owns the database initialization transaction.
export function ensureFeedbackSchema(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS feedback_migrations (version INTEGER PRIMARY KEY) STRICT");
  const current = Number(db.prepare("SELECT MAX(version) AS version FROM feedback_migrations").get()?.version);
  const record = db.prepare("INSERT INTO feedback_migrations(version) VALUES (?)");
  for (let i = current; i < migrations.length; i++) {
    migrations[i](db);
    record.run(i + 1);
  }
}
