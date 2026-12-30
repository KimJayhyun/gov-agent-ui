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

function encodeStatus(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE feedback RENAME COLUMN status TO old_status;
    ALTER TABLE feedback ADD COLUMN status TEXT NOT NULL DEFAULT 'received'
      CHECK(status IN ('received', 'processing', 'completed'));
    UPDATE feedback SET status = CASE old_status
      WHEN '접수' THEN 'received'
      WHEN '처리 중' THEN 'processing'
      WHEN '완료' THEN 'completed'
      ELSE old_status END;
    ALTER TABLE feedback DROP COLUMN old_status;
  `);
}

// Append migrations in order. Chat and feedback share the same SQLite file,
// so PRAGMA user_version cannot track the feedback schema independently.
const migrations = [
  createFeedback,
  encodeStatus,
  (db: DatabaseSync) => db.exec("ALTER TABLE feedback ADD COLUMN status_changed_at TEXT"),
  (db: DatabaseSync) => db.exec(`
    CREATE TABLE feedback_attempts (
      operation TEXT NOT NULL,
      client TEXT,
      occurred_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX feedback_attempts_time ON feedback_attempts(occurred_at);
  `),
];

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
