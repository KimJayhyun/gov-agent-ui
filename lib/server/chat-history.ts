import "server-only";
import { reactId } from "../chat-stream";

import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ChatResponse } from "../chat-contract";
import type { ChatContext, Conversation, DocumentRef, DocumentVersion, Entry } from "../chat-history";

type ConversationRow = {
  id: string;
  agent_id: string | null;
  updated_at: number;
  context_id: string | null;
  pending_task_id: string | null;
  active_turn: string | null;
  active_until: number;
  has_documents?: number;
};

let database: DatabaseSync | undefined;
const temporaryLifetime = 24 * 60 * 60 * 1000;
export const guestLifetimeSeconds = 365 * 24 * 60 * 60;

function latestCleanupTime(now: number) {
  // 03:00 KST is 18:00 UTC on the previous calendar day.
  const scheduled = new Date(now).setUTCHours(18, 0, 0, 0);
  return scheduled <= now ? scheduled : scheduled - 86_400_000;
}

function scheduleCleanup() {
  const now = Date.now();
  const next = latestCleanupTime(now) + 86_400_000;
  setTimeout(() => {
    try {
      transaction((db) => purgeExpired(db, latestCleanupTime(Date.now())));
    } catch (error) {
      console.error("Could not clean up expired chats", error);
    } finally {
      scheduleCleanup();
    }
  }, next - now).unref();
}

function purgeExpired(db: DatabaseSync, now: number, owner?: string) {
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

function deleteOwners(db: DatabaseSync, owners: string[]) {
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

export function activeGuest(owner: string) {
  return getDatabase().prepare(
    "SELECT history_key FROM users WHERE owner_id = ? AND type = 'guest' AND expires_at > ?",
  ).get(owner, Date.now()) as { history_key: string | null } | undefined;
}

function currentHistory(db: DatabaseSync, owner: string, key: string) {
  return db.prepare(`
    SELECT 1 FROM users u LEFT JOIN temporary_sessions t ON t.owner_id = u.owner_id
    WHERE u.owner_id = ? AND COALESCE(t.session_key, u.history_key, ?) = ?
  `).get(owner, key, key);
}

export function deleteConversations(owner: string, key: string, ids: string[]) {
  return transaction(db => {
    if (!currentHistory(db, owner, key)) return { status: 412 } as const;
    const exists = db.prepare("SELECT 1 FROM conversations WHERE owner_id = ? AND id = ?");
    if (!ids.every(id => exists.get(owner, id))) return { status: 404 } as const;
    const documents = db.prepare("DELETE FROM document_versions WHERE owner_id = ? AND conversation_id = ?");
    const messages = db.prepare("DELETE FROM messages WHERE owner_id = ? AND conversation_id = ?");
    const conversations = db.prepare("DELETE FROM conversations WHERE owner_id = ? AND id = ?");
    for (const id of ids) {
      documents.run(owner, id);
      messages.run(owner, id);
      conversations.run(owner, id);
    }
    // Reject writes from tabs that still hold the deleted history.
    const sessionKey = randomUUID();
    db.prepare("UPDATE users SET history_key = ? WHERE owner_id = ?").run(sessionKey, owner);
    db.prepare("UPDATE temporary_sessions SET session_key = ? WHERE owner_id = ?").run(sessionKey, owner);
    return { status: 200, sessionKey } as const;
  });
}

export function revokeGuest(owner: string, key: string) {
  return transaction(db => {
    if (!activeGuest(owner) || !currentHistory(db, owner, key)) return false;
    deleteOwners(db, [owner]);
    return true;
  });
}

export function createGuest(owner: string) {
  const db = getDatabase();
  const now = Date.now();
  const expiresAt = now + guestLifetimeSeconds * 1000;
  db.prepare(`
    INSERT INTO users (owner_id, type, created_at, last_active_at, expires_at)
    VALUES (?, 'guest', ?, ?, ?)
  `).run(owner, now, now, expiresAt);
}

export function touchGuest(owner: string) {
  const now = Date.now();
  // A late agent response must never recreate a revoked account.
  return getDatabase().prepare(`
    UPDATE users SET last_active_at = MAX(last_active_at, ?), expires_at = MAX(expires_at, ?)
    WHERE owner_id = ? AND type = 'guest' AND expires_at > ?
  `).run(now, now + guestLifetimeSeconds * 1000, owner, now).changes > 0;
}

export function temporarySessionKey(owner: string, expected?: string) {
  return transaction((db) => {
    const now = Date.now();
    purgeExpired(db, now, owner);
    if (expected === undefined) {
      db.prepare(
        `INSERT OR IGNORE INTO temporary_sessions VALUES (?, lower(hex(randomblob(16))), ?)`,
      ).run(owner, now);
    }
    const row = db
      .prepare("SELECT session_key FROM temporary_sessions WHERE owner_id = ?")
      .get(owner);
    if (!row || (expected !== undefined && row.session_key !== expected))
      return;
    db.prepare(
      "UPDATE temporary_sessions SET last_activity = ? WHERE owner_id = ?",
    ).run(now, owner);
    db.prepare(`
      INSERT INTO users (owner_id, type, created_at, last_active_at, expires_at)
      VALUES (?, 'temporary', ?, ?, ?)
      ON CONFLICT(owner_id) DO UPDATE SET
        last_active_at = excluded.last_active_at, expires_at = excluded.expires_at
    `).run(owner, now, now, now + temporaryLifetime);
    return String(row.session_key);
  });
}

function getDatabase() {
  if (database) return database;

  const path = resolve(
    /* turbopackIgnore: true */ process.env.CHAT_DB_PATH?.trim() ||
      "data/chat.sqlite3",
  );
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(path);
  try {
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      BEGIN IMMEDIATE;

      CREATE TABLE IF NOT EXISTS users (
        owner_id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('guest', 'temporary')),
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        expires_at INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS users_by_expiry ON users(type, expires_at);

      CREATE TABLE IF NOT EXISTS conversations (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        agent_id TEXT,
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
      INSERT OR IGNORE INTO temporary_sessions
        SELECT owner_id, lower(hex(randomblob(16))), MAX(updated_at)
        FROM conversations WHERE owner_id GLOB 'temporary:*' GROUP BY owner_id;

      INSERT OR IGNORE INTO users (owner_id, type, created_at, last_active_at, expires_at)
        SELECT owner_id, 'guest', MIN(updated_at), MAX(updated_at), NULL
        FROM conversations WHERE owner_id NOT GLOB 'temporary:*' GROUP BY owner_id;
      UPDATE users SET expires_at = last_active_at + ${guestLifetimeSeconds * 1000}
        WHERE type = 'guest' AND expires_at IS NULL;
      INSERT OR IGNORE INTO users (owner_id, type, created_at, last_active_at, expires_at)
        SELECT owner_id, 'temporary', last_activity, last_activity, last_activity + ${temporaryLifetime}
        FROM temporary_sessions;
    `);
    const users = connection.prepare("PRAGMA table_info(users)").all();
    if (!users.some(({ name }) => name === "history_key")) {
      connection.exec("ALTER TABLE users ADD COLUMN history_key TEXT");
    }
    const columns = connection
      .prepare("PRAGMA table_info(conversations)")
      .all();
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
    scheduleCleanup();
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}

function transaction<T>(operation: (db: DatabaseSync) => T) {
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

function getContext(row: ConversationRow): ChatContext | undefined {
  return row.context_id
    ? { contextId: row.context_id, pendingTaskId: row.pending_task_id ?? undefined }
    : undefined;
}

function toConversation(row: ConversationRow, entries: Entry[], owner?: string): Conversation | undefined {
  const [first, ...rest] = entries;
  if (!first) return;

  return {
    id: row.id, agentId: row.agent_id ?? undefined, updatedAt: row.updated_at,
    context: getContext(row), entries: [first, ...rest],
    hasDocuments: row.has_documents === 1 || undefined,
    documents: owner && row.agent_id === reactId ? readDocuments(getDatabase(), owner, row.id) : undefined,
  };
}

function readConversation(db: DatabaseSync, owner: string, id: string) {
  return db.prepare("SELECT * FROM conversations WHERE owner_id = ? AND id = ?")
    .get(owner, id) as ConversationRow | undefined;
}

function readMessages(db: DatabaseSync, owner: string, id: string) {
  return db.prepare(`
    SELECT id, kind, json_quote(text) AS text FROM messages WHERE owner_id = ? AND conversation_id = ?
    ORDER BY sequence
  `).all(owner, id).map((row) => decodeMessage(row as Entry));
}

// Node's SQLite text result stops at a NUL byte. JSON quoting preserves it on reads.
function decodeMessage(entry: Entry): Entry {
  return { ...entry, text: JSON.parse(entry.text) as string };
}

export function listConversations(owner: string) {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT c.*, m.id AS message_id, m.kind, json_quote(m.text) AS text, d.present AS has_documents
    FROM conversations c
    JOIN messages m ON m.owner_id = c.owner_id AND m.conversation_id = c.id
    LEFT JOIN (SELECT conversation_id, 1 AS present FROM document_versions
      WHERE owner_id = ? GROUP BY conversation_id) d ON d.conversation_id = c.id
    WHERE c.owner_id = ?
    ORDER BY c.updated_at DESC, c.id, m.sequence
  `).all(owner, owner) as (ConversationRow & { message_id: string; kind: Entry["kind"]; text: string })[];
  const conversations = new Map<string, Conversation>();
  for (const row of rows) {
    const entry = decodeMessage({ id: row.message_id, kind: row.kind, text: row.text });
    const saved = conversations.get(row.id);
    if (saved) saved.entries.push(entry);
    else {
      const conversation = toConversation(row, [entry]);
      if (conversation) conversations.set(row.id, conversation);
    }
  }
  return [...conversations.values()];
}

function addMessage(db: DatabaseSync, owner: string, conversationId: string, entry: Entry, reference: string | null = null) {
  db.prepare(`
    INSERT INTO messages (owner_id, conversation_id, id, kind, text, document_ref) VALUES (?, ?, ?, ?, ?, ?)
  `).run(owner, conversationId, entry.id, entry.kind, entry.text, reference);
}

export function importConversations(owner: string, records: Conversation[], defaultAgentId?: string) {
  transaction((db) => {
    if (activeGuest(owner)?.history_key !== null) return;
    const insert = db.prepare(`
      INSERT INTO conversations (owner_id, id, updated_at, context_id, pending_task_id, agent_id)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (owner_id, id) DO NOTHING
    `);
    for (const { id, entries, context, updatedAt } of records) {
      const result = insert.run(
        owner, id, updatedAt, context?.contextId ?? null, context?.pendingTaskId ?? null, defaultAgentId ?? null,
      );
      if (result.changes === 0) continue;
      for (const entry of entries) addMessage(db, owner, id, entry);
    }
  });
}

function readDocuments(db: DatabaseSync, owner: string, id: string) {
  return db.prepare(`SELECT artifact_id AS artifactId, version, json_quote(text) AS text, source,
    created_at AS createdAt FROM document_versions WHERE owner_id = ? AND conversation_id = ?
    ORDER BY rowid`).all(owner, id).map(row => ({ ...row, text: JSON.parse(String(row.text)) }) as DocumentVersion);
}

export function loadDocumentConversation(owner: string, id: string) {
  const db = getDatabase();
  const row = readConversation(db, owner, id);
  if (row?.agent_id !== reactId) return;
  return toConversation(row, readMessages(db, owner, id), owner);
}

function latestDocument(db: DatabaseSync, owner: string, id: string, ref: DocumentRef) {
  const row = db.prepare(`SELECT version, json_quote(text) AS text FROM document_versions
    WHERE owner_id = ? AND conversation_id = ? AND artifact_id = ? ORDER BY version DESC LIMIT 1`)
    .get(owner, id, ref.artifactId);
  return row?.version === ref.version ? JSON.parse(String(row.text)) as string : undefined;
}

function appendVersion(db: DatabaseSync, owner: string, id: string, artifactId: string, text: string, source: DocumentVersion["source"]) {
  db.prepare(`INSERT INTO document_versions
    SELECT ?, ?, ?, COALESCE(MAX(version), 0) + 1, ?, ?, ? FROM document_versions
    WHERE owner_id = ? AND conversation_id = ? AND artifact_id = ?`)
    .run(owner, id, artifactId, text, source, Date.now(), owner, id, artifactId);
}

export function saveDocument(owner: string, id: string, ref: DocumentRef, change: string | number) {
  return transaction(db => {
    const row = readConversation(db, owner, id);
    if (row?.agent_id !== reactId || (row.active_turn && row.active_until > Date.now())) return;
    const previous = latestDocument(db, owner, id, ref);
    if (previous === undefined) return;
    const restoring = typeof change === "number";
    const text = restoring
      ? readDocuments(db, owner, id).find(doc => doc.artifactId === ref.artifactId && doc.version === change)?.text
      : change;
    if (text === undefined) return;
    if (restoring || previous !== text) {
      appendVersion(db, owner, id, ref.artifactId, text, restoring ? "restore" : "user");
      db.prepare("UPDATE conversations SET updated_at = MAX(updated_at + 1, ?) WHERE owner_id = ? AND id = ?")
        .run(Date.now(), owner, id);
    }
    const current = readConversation(db, owner, id);
    return current && toConversation(current, readMessages(db, owner, id), owner);
  });
}

export function beginTurn(owner: string, key: string, { id, turn, message, agentId, defaultAgentId, timeoutMs, document }: {
  document?: DocumentRef;
  id: string;
  turn: string;
  message: string;
  agentId: string;
  defaultAgentId: string | undefined;
  timeoutMs: number;
}) {
  return transaction((db) => {
    if (!currentHistory(db, owner, key)) return { state: "changed" } as const;
    const now = Date.now();
    const row = readConversation(db, owner, id);
    if (row && (row.agent_id ?? defaultAgentId) !== agentId) return { state: "agent_mismatch" } as const;
    const reference = document ? JSON.stringify([document.artifactId, document.version]) : null;
    const turnMessages = db.prepare(`
      SELECT id, (text = ? AND document_ref IS ?) AS matches FROM messages WHERE owner_id = ? AND conversation_id = ?
      AND id IN (?, ?)
    `).all(message, reference, owner, id, turn, `${turn}-reply`) as { id: string; matches: number }[];
    const original = turnMessages.find((entry) => entry.id === turn);
    if (original && !original.matches) return { state: "mismatch" } as const;
    if (row && turnMessages.some((entry) => entry.id === `${turn}-reply`)) {
      const conversation = toConversation(row, readMessages(db, owner, id), owner);
      if (conversation) return { state: "completed", conversation } as const;
    }
    if (row?.active_turn && row.active_until > now) return { state: "busy" } as const;

    const markdown = document && agentId === reactId ? latestDocument(db, owner, id, document) : undefined;
    if (document && markdown === undefined) return { state: "stale" } as const;
    const expiresAt = now + timeoutMs;
    db.prepare(`
      INSERT INTO conversations (owner_id, id, updated_at, active_turn, active_until, agent_id)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (owner_id, id) DO UPDATE SET
        updated_at = MAX(conversations.updated_at + 1, excluded.updated_at),
        active_turn = excluded.active_turn,
        active_until = excluded.active_until,
        agent_id = excluded.agent_id
    `).run(owner, id, now, turn, expiresAt, agentId);
    if (!original) {
      addMessage(db, owner, id, { id: turn, kind: "user", text: message }, reference);
    }
    const documentIds = agentId === reactId
      ? db.prepare("SELECT DISTINCT artifact_id FROM document_versions WHERE owner_id = ? AND conversation_id = ?")
        .all(owner, id).map(item => String(item.artifact_id))
      : [];
    return { state: "started", markdown, documentIds, context: row && getContext(row), expiresAt } as const;
  });
}

export function finishTurn(owner: string, id: string, turn: string, expiresAt: number, reply: ChatResponse, target?: DocumentRef) {
  return transaction((db) => {
    const row = readConversation(db, owner, id);
    if (!row) return;
    if (row.active_turn !== turn || row.active_until !== expiresAt || expiresAt <= Date.now() ||
        (target && latestDocument(db, owner, id, target) === undefined)) return;
    addMessage(db, owner, id, {
      id: `${turn}-reply`, kind: reply.status === "error" ? "error" : "agent", text: reply.text,
    });
    if (row.agent_id === reactId && reply.status === "completed" && reply.documents) {
      for (const [artifactId, text] of reply.documents) {
        if (text.trim()) appendVersion(db, owner, id, artifactId, text, "agent");
      }
    }
    const contextId = "contextId" in reply ? reply.contextId : row.context_id;
    const taskId = "contextId" in reply
      ? reply.status === "input_required" ? reply.taskId : null
      : row.pending_task_id;
    db.prepare(`
      UPDATE conversations SET updated_at = MAX(updated_at + 1, ?), context_id = ?,
        pending_task_id = ?, active_turn = NULL, active_until = 0
      WHERE owner_id = ? AND id = ?
    `).run(Date.now(), contextId, taskId, owner, id);
    const current = readConversation(db, owner, id);
    return current && toConversation(current, readMessages(db, owner, id), owner);
  });
}
