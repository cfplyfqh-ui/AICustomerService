import defaultKb from "../seed/knowledge_base.txt";
import type { AiResult, ChatMessage, Settings } from "./types";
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

export async function markHandoff(db: D1Database, sessionId: string, reason: string): Promise<void> {
  await db.prepare(
    `UPDATE chat_sessions
     SET status = 'human', handoff_reason = ?, handoff_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE session_id = ?`,
  ).bind(reason, sessionId).run();
}

export async function clearHandoff(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare(
    `UPDATE chat_sessions
     SET status = 'active', handoff_reason = '', handoff_at = '', updated_at = CURRENT_TIMESTAMP
     WHERE session_id = ?`,
  ).bind(sessionId).run();
}

export async function getChatSessionMeta(db: D1Database, sessionId: string): Promise<{ status: string; handoff_reason: string } | null> {
  const row = await db.prepare(
    "SELECT status, handoff_reason FROM chat_sessions WHERE session_id = ?",
  ).bind(sessionId).first<{ status: string; handoff_reason: string }>();
  return row ? { status: row.status, handoff_reason: row.handoff_reason || "" } : null;
}

export interface FaqRow {
  id: number;
  question: string;
  answer: string;
  keywords: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface FaqSuggestionRow {
  id: number;
  question: string;
  answer: string;
  source_session_id: string;
  status: string;
  created_at: string;
}

export async function listFaqs(db: D1Database): Promise<FaqRow[]> {
  const result = await db.prepare(
    "SELECT id, question, answer, keywords, enabled, created_at, updated_at FROM faqs ORDER BY id DESC LIMIT 200",
  ).all<FaqRow>();
  return result.results || [];
}

export async function listEnabledFaqs(db: D1Database): Promise<FaqRow[]> {
  const result = await db.prepare(
    "SELECT id, question, answer, keywords, enabled, created_at, updated_at FROM faqs WHERE enabled = 1 ORDER BY id DESC LIMIT 200",
  ).all<FaqRow>();
  return result.results || [];
}

export async function insertFaq(db: D1Database, question: string, answer: string, keywords: string): Promise<number> {
  const inserted = await db.prepare(
    "INSERT INTO faqs (question, answer, keywords, enabled) VALUES (?, ?, ?, 1)",
  ).bind(question, answer, keywords).run();
  return Number(inserted.meta.last_row_id || 0);
}

export async function setFaqEnabled(db: D1Database, id: number, enabled: boolean): Promise<void> {
  await db.prepare(
    "UPDATE faqs SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).bind(enabled ? 1 : 0, id).run();
}

export async function deleteFaq(db: D1Database, id: number): Promise<void> {
  await db.prepare("DELETE FROM faqs WHERE id = ?").bind(id).run();
}

export async function listFaqSuggestions(db: D1Database): Promise<FaqSuggestionRow[]> {
  const result = await db.prepare(
    `SELECT id, question, answer, source_session_id, status, created_at
     FROM faq_suggestions WHERE status = 'pending' ORDER BY id DESC LIMIT 50`,
  ).all<FaqSuggestionRow>();
  return result.results || [];
}

export async function extractFaqSuggestions(db: D1Database): Promise<number> {
  const pairs = await db.prepare(
    `SELECT m.session_id AS session_id, m.content AS answer,
            (SELECT u.content FROM chat_messages u
             WHERE u.session_id = m.session_id AND u.role = 'user' AND u.id < m.id
             ORDER BY u.id DESC LIMIT 1) AS question
     FROM chat_messages m
     WHERE m.source = 'staff' AND m.msg_type = 'text' AND length(m.content) BETWEEN 2 AND 500
     ORDER BY m.id DESC
     LIMIT 40`,
  ).all<{ session_id: string; answer: string; question: string | null }>();
  let added = 0;
  for (const pair of pairs.results || []) {
    const question = String(pair.question || "").replace(/\s+/g, " ").trim();
    const answer = String(pair.answer || "").replace(/\s+/g, " ").trim();
    if (question.length < 2 || question.length > 200 || answer.length < 2) continue;
    const exists = await db.prepare(
      `SELECT 1 AS found FROM faqs WHERE question = ?
       UNION ALL
       SELECT 1 AS found FROM faq_suggestions WHERE question = ? AND status = 'pending'
       LIMIT 1`,
    ).bind(question, question).first<{ found: number }>();
    if (exists) continue;
    await db.prepare(
      "INSERT INTO faq_suggestions (question, answer, source_session_id, status) VALUES (?, ?, ?, 'pending')",
    ).bind(question, answer.slice(0, 2000), pair.session_id || "").run();
    added += 1;
  }
  return added;
}

export async function approveFaqSuggestion(db: D1Database, id: number): Promise<number> {
  const row = await db.prepare(
    "SELECT question, answer FROM faq_suggestions WHERE id = ? AND status = 'pending'",
  ).bind(id).first<{ question: string; answer: string }>();
  if (!row) return 0;
  const faqId = await insertFaq(db, row.question, row.answer, "");
  await db.prepare("UPDATE faq_suggestions SET status = 'approved' WHERE id = ?").bind(id).run();
  return faqId;
}

export async function dismissFaqSuggestion(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE faq_suggestions SET status = 'dismissed' WHERE id = ? AND status = 'pending'").bind(id).run();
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
  handoff_reason: string;
  last_seen_at: string;
  last_role: string;
  last_type: string;
  last_content: string;
}

export interface HistorySessionRow {
  session_id: string;
  status: string;
  updated_at: string;
  created_at: string;
  message_count: number;
  last_type: string;
  last_content: string;
}

export async function listHistorySessions(
  db: D1Database,
  query: string,
  page: number,
  pageSize: number,
): Promise<{ total: number; page: number; sessions: HistorySessionRow[] }> {
  const size = Math.max(1, Math.min(50, Math.trunc(pageSize)));
  const like = query ? `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : "";
  const filter = query
    ? "WHERE s.session_id LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM chat_messages hit WHERE hit.session_id = s.session_id AND hit.content LIKE ? ESCAPE '\\')"
    : "";
  const countSql = `SELECT COUNT(*) AS n
     FROM chat_sessions s
     INNER JOIN (SELECT session_id FROM chat_messages GROUP BY session_id) c ON c.session_id = s.session_id
     ${filter}`;
  const countRow = await (query ? db.prepare(countSql).bind(like, like) : db.prepare(countSql)).first<{ n: number }>();
  const total = Number(countRow?.n || 0);
  const pages = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, Math.trunc(page)), pages);
  const offset = (safePage - 1) * size;
  const listSql = `SELECT s.session_id AS session_id, s.status AS status, s.updated_at AS updated_at,
            s.created_at AS created_at, c.message_count AS message_count, c.last_id AS last_id
     FROM chat_sessions s
     INNER JOIN (
       SELECT session_id, COUNT(*) AS message_count, MAX(id) AS last_id
       FROM chat_messages
       GROUP BY session_id
     ) c ON c.session_id = s.session_id
     ${filter}
     ORDER BY s.updated_at DESC, s.session_id DESC
     LIMIT ? OFFSET ?`;
  const listed = await (query
    ? db.prepare(listSql).bind(like, like, size, offset)
    : db.prepare(listSql).bind(size, offset)
  ).all<{
    session_id: string;
    status: string;
    updated_at: string;
    created_at: string;
    message_count: number;
    last_id: number;
  }>();
  const rows = listed.results || [];
  const ids = rows.map((row) => Number(row.last_id)).filter((id) => id > 0);
  const last = new Map<number, { content: string; msg_type: string }>();
  if (ids.length) {
    const messages = await db.prepare(
      `SELECT id, content, msg_type FROM chat_messages WHERE id IN (${ids.map(() => "?").join(",")})`,
    ).bind(...ids).all<{ id: number; content: string; msg_type: string }>();
    for (const item of messages.results || []) last.set(Number(item.id), item);
  }
  return {
    total,
    page: safePage,
    sessions: rows.map((row) => {
      const tail = last.get(Number(row.last_id));
      return {
        session_id: row.session_id,
        status: row.status || "active",
        updated_at: row.updated_at || "",
        created_at: row.created_at || "",
        message_count: Number(row.message_count || 0),
        last_type: tail?.msg_type || "text",
        last_content: tail?.content || "",
      };
    }),
  };
}

export async function getHistorySession(
  db: D1Database,
  sessionId: string,
): Promise<{ status: string; handoff_reason: string; updated_at: string } | null> {
  const row = await db.prepare(
    "SELECT status, handoff_reason, updated_at FROM chat_sessions WHERE session_id = ?",
  ).bind(sessionId).first<{ status: string; handoff_reason: string; updated_at: string }>();
  return row ? { status: row.status || "active", handoff_reason: row.handoff_reason || "", updated_at: row.updated_at || "" } : null;
}

export async function listHistoryMessages(
  db: D1Database,
  sessionId: string,
  beforeId: number,
  limit = 80,
): Promise<{ messages: ChatMessage[]; has_older: boolean; message_count: number }> {
  const cap = Math.max(20, Math.min(200, Math.trunc(limit)));
  const countRow = await db.prepare("SELECT COUNT(*) AS n FROM chat_messages WHERE session_id = ?").bind(sessionId).first<{ n: number }>();
  const sql = beforeId > 0
    ? `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
       FROM chat_messages WHERE session_id = ? AND id < ? ORDER BY id DESC LIMIT ?`
    : `SELECT id, session_id, role, content, source, msg_type, media_url, created_at
       FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT ?`;
  const result = beforeId > 0
    ? await db.prepare(sql).bind(sessionId, beforeId, cap + 1).all<ChatMessage>()
    : await db.prepare(sql).bind(sessionId, cap + 1).all<ChatMessage>();
  const rows = result.results || [];
  return {
    messages: rows.slice(0, cap).reverse(),
    has_older: rows.length > cap,
    message_count: Number(countRow?.n || 0),
  };
}

export async function listOnlineVisitors(db: D1Database, withinSeconds: number): Promise<OnlineVisitorRow[]> {
  const window = Math.max(15, Math.min(300, Math.trunc(withinSeconds)));
  const result = await db.prepare(
    `SELECT s.session_id, s.status, s.handoff_reason, s.last_seen_at,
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

export async function persistAiResult(db: D1Database, sessionId: string, outcome: AiResult): Promise<number> {
  let id = 0;
  if (outcome.reply) {
    id = await addChatMessage(db, sessionId, "assistant", outcome.reply, outcome.source || "bot");
  }
  if (outcome.handoff) await markHandoff(db, sessionId, outcome.reason || "cannot_answer");
  return id;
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
