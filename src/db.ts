import defaultKb from "../seed/knowledge_base.txt";
import type { ChatMessage, Settings } from "./types";
import { normalizeSettings } from "./settings";
import { beijingParts } from "./util";

export async function loadSettings(db: D1Database): Promise<Settings> {
  const row = await db.prepare("SELECT data FROM app_settings WHERE id = 1").first<{ data: string }>();
  if (!row) {
    await db.prepare("INSERT INTO app_settings (id, data) VALUES (1, '{}')").run();
    return normalizeSettings({});
  }
  try {
    return normalizeSettings(JSON.parse(row.data) as Partial<Settings>);
  } catch {
    return normalizeSettings({});
  }
}

export async function saveSettings(db: D1Database, settings: Settings): Promise<void> {
  const payload = JSON.stringify(normalizeSettings(settings));
  await db.prepare(
    "INSERT INTO app_settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
  ).bind(payload).run();
}

export async function loadKbText(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT value FROM app_kv WHERE key = 'knowledge_base'").first<{ value: string }>();
  if (row) return row.value;
  await db.prepare("INSERT OR IGNORE INTO app_kv (key, value) VALUES ('knowledge_base', ?)").bind(defaultKb).run();
  const created = await db.prepare("SELECT value FROM app_kv WHERE key = 'knowledge_base'").first<{ value: string }>();
  return created?.value ?? defaultKb;
}

export async function writeKbText(db: D1Database, content: string): Promise<void> {
  await db.prepare(
    "INSERT INTO app_kv (key, value) VALUES ('knowledge_base', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).bind(content).run();
}

export async function ensureChatSession(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare(
    `INSERT INTO chat_sessions (session_id, status)
     VALUES (?, 'active')
     ON CONFLICT(session_id) DO UPDATE SET updated_at = CURRENT_TIMESTAMP`,
  ).bind(sessionId).run();
}

export async function setChatSessionStatus(db: D1Database, sessionId: string, status: string): Promise<void> {
  await db.prepare(
    "UPDATE chat_sessions SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?",
  ).bind(status, sessionId).run();
}

export async function getChatSessionStatus(db: D1Database, sessionId: string): Promise<string | null> {
  const row = await db.prepare("SELECT status FROM chat_sessions WHERE session_id = ?").bind(sessionId).first<{ status: string }>();
  return row?.status ?? null;
}

export async function touchPresence(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare(
    "UPDATE chat_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE session_id = ?",
  ).bind(sessionId).run();
}

export interface OnlineVisitorRow {
  session_id: string;
  status: string;
  last_seen_at: string;
  last_role: string;
  last_type: string;
  last_content: string;
}

export async function listOnlineVisitors(db: D1Database, withinSeconds: number): Promise<OnlineVisitorRow[]> {
  const window = Math.max(15, Math.min(300, Math.trunc(withinSeconds)));
  const result = await db.prepare(
    `SELECT s.session_id, s.status, s.last_seen_at,
            COALESCE(m.role, '') AS last_role,
            COALESCE(m.msg_type, '') AS last_type,
            COALESCE(m.content, '') AS last_content
     FROM chat_sessions s
     LEFT JOIN chat_messages m ON m.id = (
       SELECT MAX(id) FROM chat_messages WHERE session_id = s.session_id
     )
     WHERE s.last_seen_at >= datetime('now', '-${window} seconds')
     ORDER BY s.last_seen_at DESC
     LIMIT 50`,
  ).all<OnlineVisitorRow>();
  return result.results || [];
}

function logLine(role: string, content: string, source: string, msgType: string, mediaUrl: string): string {
  const body = msgType === "image" ? `[图片] ${mediaUrl}${content ? ` ${content}` : ""}` : content;
  return `[${beijingParts().stamp}] [${source}] [${role}] ${body}\n`;
}

export async function addChatMessage(
  db: D1Database,
  sessionId: string,
  role: string,
  content: string,
  source = "web",
  msgType = "text",
  mediaUrl = "",
): Promise<number> {
  const inserted = await db.prepare(
    `INSERT INTO chat_messages (session_id, role, content, source, msg_type, media_url)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(sessionId, role, content, source, msgType, mediaUrl).run();
  await db.prepare(
    "UPDATE chat_sessions SET updated_at = CURRENT_TIMESTAMP, log_text = log_text || ? WHERE session_id = ?",
  ).bind(logLine(role, content, source, msgType, mediaUrl), sessionId).run();
  return Number(inserted.meta.last_row_id || 0);
}

export async function getChatHistory(db: D1Database, sessionId: string, afterId = 0, limit = 100): Promise<ChatMessage[]> {
  const result = await db.prepare(
    `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
     FROM chat_messages WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
  ).bind(sessionId, afterId, limit).all<ChatMessage>();
  return result.results || [];
}

export async function getRecentChatMessages(db: D1Database, sessionId: string, limit = 12): Promise<ChatMessage[]> {
  const result = await db.prepare(
    `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
     FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT ?`,
  ).bind(sessionId, limit).all<ChatMessage>();
  return (result.results || []).slice().reverse();
}

export async function getSessionMemory(db: D1Database, sessionId: string): Promise<{ memory_summary: string; memory_upto_message_id: number }> {
  const row = await db.prepare(
    "SELECT memory_summary, memory_upto_message_id FROM chat_sessions WHERE session_id = ?",
  ).bind(sessionId).first<{ memory_summary: string; memory_upto_message_id: number }>();
  return {
    memory_summary: row?.memory_summary || "",
    memory_upto_message_id: Number(row?.memory_upto_message_id || 0),
  };
}

export async function updateSessionMemory(db: D1Database, sessionId: string, summary: string, uptoId: number): Promise<void> {
  await db.prepare(
    `UPDATE chat_sessions
     SET memory_summary = ?, memory_upto_message_id = ?, updated_at = CURRENT_TIMESTAMP
     WHERE session_id = ?`,
  ).bind(summary, uptoId, sessionId).run();
}

export async function getMessagesRange(
  db: D1Database,
  sessionId: string,
  afterId = 0,
  beforeOrEqualId = 0,
  limit = 100,
): Promise<ChatMessage[]> {
  const statement = beforeOrEqualId > 0
    ? db.prepare(
      `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
       FROM chat_messages WHERE session_id = ? AND id > ? AND id <= ? ORDER BY id ASC LIMIT ?`,
    ).bind(sessionId, afterId, beforeOrEqualId, limit)
    : db.prepare(
      `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
       FROM chat_messages WHERE session_id = ? AND id > ? ORDER BY id ASC LIMIT ?`,
    ).bind(sessionId, afterId, limit);
  const result = await statement.all<ChatMessage>();
  return result.results || [];
}

export interface TelegramBridge {
  session_id: string;
  tg_chat_id: string;
  tg_thread_id: number;
  topic_name: string;
  status: string;
}

export async function getBridgeBySession(db: D1Database, sessionId: string): Promise<TelegramBridge | null> {
  return db.prepare(
    "SELECT session_id, tg_chat_id, tg_thread_id, topic_name, status FROM telegram_session_bridge WHERE session_id = ?",
  ).bind(sessionId).first<TelegramBridge>();
}

export async function getBridgeByThread(db: D1Database, tgChatId: string, tgThreadId: number): Promise<TelegramBridge | null> {
  return db.prepare(
    "SELECT session_id, tg_chat_id, tg_thread_id, topic_name, status FROM telegram_session_bridge WHERE tg_chat_id = ? AND tg_thread_id = ?",
  ).bind(String(tgChatId), tgThreadId).first<TelegramBridge>();
}

export async function upsertBridge(db: D1Database, sessionId: string, tgChatId: string, tgThreadId: number, topicName: string, status = "active"): Promise<void> {
  await db.prepare(
    `INSERT INTO telegram_session_bridge (session_id, tg_chat_id, tg_thread_id, topic_name, status)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       tg_chat_id = excluded.tg_chat_id,
       tg_thread_id = excluded.tg_thread_id,
       topic_name = excluded.topic_name,
       status = excluded.status,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(sessionId, String(tgChatId), tgThreadId, topicName, status).run();
}

export async function setBridgeStatus(db: D1Database, sessionId: string, status: string): Promise<void> {
  await db.prepare(
    "UPDATE telegram_session_bridge SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?",
  ).bind(status, sessionId).run();
}

export async function findUser(db: D1Database, username: string): Promise<{ username: string; password_hash: string } | null> {
  return db.prepare("SELECT username, password_hash FROM users WHERE username = ?").bind(username).first<{ username: string; password_hash: string }>();
}

export async function updateCredentials(db: D1Database, oldUsername: string, newUsername: string, newPasswordHash: string): Promise<void> {
  if (newUsername && newPasswordHash) {
    await db.prepare("UPDATE users SET username = ?, password_hash = ? WHERE username = ?").bind(newUsername, newPasswordHash, oldUsername).run();
  } else if (newUsername) {
    await db.prepare("UPDATE users SET username = ? WHERE username = ?").bind(newUsername, oldUsername).run();
  } else if (newPasswordHash) {
    await db.prepare("UPDATE users SET password_hash = ? WHERE username = ?").bind(newPasswordHash, oldUsername).run();
  }
}
