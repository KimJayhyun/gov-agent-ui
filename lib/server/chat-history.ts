import "server-only";

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ChatResponse } from "../chat-contract";
import type { ChatContext, Conversation, Entry } from "../chat-history";

type ConversationRow = {
  id: string;
  agent_id: string | null;
  updated_at: number;
  context_id: string | null;
  pending_task_id: string | null;
  active_turn: string | null;
  active_until: number;
};

let database: DatabaseSync | undefined;

function getDatabase() {
  if (database) return database;

  const path = resolve(/* turbopackIgnore: true */ process.env.CHAT_DB_PATH?.trim() || "data/chat.sqlite3");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(path);
  try {
    connection.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      BEGIN IMMEDIATE;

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

      CREATE INDEX IF NOT EXISTS messages_by_conversation
      ON messages (owner_id, conversation_id, sequence);
    `);
    const columns = connection.prepare("PRAGMA table_info(conversations)").all();
    if (!columns.some(({ name }) => name === "agent_id")) {
      connection.exec("ALTER TABLE conversations ADD COLUMN agent_id TEXT");
    }
    connection.exec("COMMIT");
    database = connection;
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

function toConversation(row: ConversationRow, entries: Entry[]): Conversation | undefined {
  const [first, ...rest] = entries;
  if (!first) return;

  return {
    id: row.id, agentId: row.agent_id ?? undefined, updatedAt: row.updated_at,
    context: getContext(row), entries: [first, ...rest],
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
    SELECT c.*, m.id AS message_id, m.kind, json_quote(m.text) AS text
    FROM conversations c
    JOIN messages m ON m.owner_id = c.owner_id AND m.conversation_id = c.id
    WHERE c.owner_id = ?
    ORDER BY c.updated_at DESC, c.id, m.sequence
  `).all(owner) as (ConversationRow & { message_id: string; kind: Entry["kind"]; text: string })[];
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

function addMessage(db: DatabaseSync, owner: string, conversationId: string, entry: Entry) {
  db.prepare(`
    INSERT INTO messages (owner_id, conversation_id, id, kind, text) VALUES (?, ?, ?, ?, ?)
  `).run(owner, conversationId, entry.id, entry.kind, entry.text);
}

export function importConversations(owner: string, records: Conversation[], defaultAgentId?: string) {
  transaction((db) => {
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

export function beginTurn(owner: string, { id, turn, message, agentId, defaultAgentId, timeoutMs }: {
  id: string;
  turn: string;
  message: string;
  agentId: string;
  defaultAgentId: string | undefined;
  timeoutMs: number;
}) {
  return transaction((db) => {
    const now = Date.now();
    const row = readConversation(db, owner, id);
    if (row && (row.agent_id ?? defaultAgentId) !== agentId) return { state: "agent_mismatch" } as const;
    const turnMessages = db.prepare(`
      SELECT id, text = ? AS matches FROM messages WHERE owner_id = ? AND conversation_id = ?
      AND id IN (?, ?)
    `).all(message, owner, id, turn, `${turn}-reply`) as { id: string; matches: number }[];
    const original = turnMessages.find((entry) => entry.id === turn);
    if (original && !original.matches) return { state: "mismatch" } as const;
    if (row && turnMessages.some((entry) => entry.id === `${turn}-reply`)) {
      const conversation = toConversation(row, readMessages(db, owner, id));
      if (conversation) return { state: "completed", conversation } as const;
    }
    if (row?.active_turn && row.active_until > now) return { state: "busy" } as const;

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
      addMessage(db, owner, id, { id: turn, kind: "user", text: message });
    }
    return { state: "started", context: row && getContext(row), expiresAt } as const;
  });
}

export function finishTurn(owner: string, id: string, turn: string, expiresAt: number, reply: ChatResponse) {
  return transaction((db) => {
    const row = readConversation(db, owner, id);
    if (!row) return;
    if (row.active_turn === turn && row.active_until === expiresAt) {
      addMessage(db, owner, id, {
        id: `${turn}-reply`, kind: reply.status === "error" ? "error" : "agent", text: reply.text,
      });
      const contextId = "contextId" in reply ? reply.contextId : row.context_id;
      const taskId = "contextId" in reply
        ? reply.status === "input_required" ? reply.taskId : null
        : row.pending_task_id;
      db.prepare(`
        UPDATE conversations SET updated_at = MAX(updated_at + 1, ?), context_id = ?,
          pending_task_id = ?, active_turn = NULL, active_until = 0
        WHERE owner_id = ? AND id = ?
      `).run(Date.now(), contextId, taskId, owner, id);
    }
    const current = readConversation(db, owner, id);
    return current && toConversation(current, readMessages(db, owner, id));
  });
}
