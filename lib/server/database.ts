import "server-only";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { latestCleanupTime, purgeExpired, scheduleCleanup } from "./chat-retention";

let database: DatabaseSync | undefined;

export function getDatabase() {
  if (database) return database;

  const path = resolve(/* turbopackIgnore: true */ process.env.CHAT_DB_PATH?.trim() || "data/chat.sqlite3");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(path);
  try {
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS user_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;

      CREATE TABLE IF NOT EXISTS users (
        owner_id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('guest', 'temporary')),
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        history_key TEXT
      ) STRICT;
      CREATE INDEX IF NOT EXISTS users_by_expiry ON users(type, expires_at);

      CREATE TABLE IF NOT EXISTS conversations (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        context_id TEXT,
        pending_task_id TEXT,
        active_turn TEXT,
        active_until INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS messages (
        sequence INTEGER PRIMARY KEY,
        owner_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('user', 'agent', 'error')),
        text TEXT NOT NULL,
        UNIQUE (owner_id, conversation_id, id),
        FOREIGN KEY (owner_id, conversation_id) REFERENCES conversations (owner_id, id)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS document_versions (
        owner_id TEXT NOT NULL, conversation_id TEXT NOT NULL, artifact_id TEXT NOT NULL,
        version INTEGER NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (owner_id, conversation_id, artifact_id, version),
        FOREIGN KEY (owner_id, conversation_id) REFERENCES conversations (owner_id, id)
      ) STRICT;

      CREATE INDEX IF NOT EXISTS messages_by_conversation
      ON messages (owner_id, conversation_id, sequence);

      CREATE TABLE IF NOT EXISTS temporary_sessions (
        owner_id TEXT PRIMARY KEY, session_key TEXT NOT NULL, last_activity INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS temporary_activity ON temporary_sessions(last_activity);
    `);
    const requests = connection.prepare("PRAGMA table_info(user_requests)").all();
    if (!requests.some(({ name }) => name === "submission_key")) {
      connection.exec("ALTER TABLE user_requests ADD COLUMN submission_key TEXT");
    }
    if (!requests.some(({ name }) => name === "status")) {
      connection.exec("ALTER TABLE user_requests ADD COLUMN status TEXT NOT NULL DEFAULT '접수'");
    }
    connection.exec("CREATE UNIQUE INDEX IF NOT EXISTS requests_by_key ON user_requests(submission_key)");
    const columns = connection.prepare("PRAGMA table_info(conversations)").all();
    if (!columns.some(({ name }) => name === "agent_id")) {
      connection.exec("ALTER TABLE conversations ADD COLUMN agent_id TEXT");
    }
    const messages = connection.prepare("PRAGMA table_info(messages)").all();
    if (!messages.some(({ name }) => name === "document_ref")) {
      connection.exec("ALTER TABLE messages ADD COLUMN document_ref TEXT");
    }
    purgeExpired(connection, latestCleanupTime(Date.now()));
    connection.exec("COMMIT");
    database = connection;
    scheduleCleanup(cutoff => transaction(db => purgeExpired(db, cutoff)));
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}

export function transaction<T>(operation: (db: DatabaseSync) => T) {
  const db = getDatabase();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
