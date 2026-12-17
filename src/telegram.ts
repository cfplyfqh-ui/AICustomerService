import { getBridgeBySession, getBridgeByThread, setBridgeStatus, upsertBridge } from "./db";
import { loadSettings } from "./db";
import type { Settings } from "./types";

export interface TgResult {
  ok: boolean;
  description?: string;
  result?: Record<string, unknown>;
  skipped?: boolean;
  reason?: string;
  thread_id?: number;
  topic_name?: string;
  group_id?: string;
  bot_username?: string;
  group_title?: string;
  webhook_url?: string;
}

async function botCall(settings: Settings, method: string, payload: Record<string, unknown>, timeoutMs = 10000): Promise<TgResult> {
  const token = settings.telegram_bot_token.trim();
  if (!token) return { ok: false, description: "Telegram bot token 未配置" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await response.json() as { ok?: boolean; description?: string; result?: Record<string, unknown> };
    if (!data.ok) return { ok: false, description: data.description || "Telegram API 调用失败" };
    return { ok: true, result: data.result };
  } catch (error) {
    return { ok: false, description: `Telegram API 异常: ${String(error)}` };
  } finally {
    clearTimeout(timer);
  }
}

async function botGet(settings: Settings, method: string, params: Record<string, string> = {}): Promise<TgResult> {
  const token = settings.telegram_bot_token.trim();
  if (!token) return { ok: false, description: "Telegram bot token 未配置" };
  const url = new URL(`https://api.telegram.org/bot${token}/${method}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  try {
    const response = await fetch(url);
    const data = await response.json() as { ok?: boolean; description?: string; result?: Record<string, unknown> };
    if (!data.ok) return { ok: false, description: data.description || "Telegram API 调用失败" };
    return { ok: true, result: data.result };
  } catch (error) {
    return { ok: false, description: `Telegram API 异常: ${String(error)}` };
  }
}

export async function testTelegramConnectivity(db: D1Database): Promise<TgResult> {
  const settings = await loadSettings(db);
  const groupId = settings.telegram_group_id.trim();
  if (!groupId) return { ok: false, description: "Telegram 群ID未配置" };
  const me = await botGet(settings, "getMe");
  if (!me.ok) return me;
  const chat = await botGet(settings, "getChat", { chat_id: groupId });
  if (!chat.ok) return chat;
  return {
    ok: true,
    bot_username: String(me.result?.username || ""),
    group_title: String(chat.result?.title || ""),
  };
}

export async function setTelegramWebhook(db: D1Database): Promise<TgResult> {
  const settings = await loadSettings(db);
  const webhookUrl = settings.telegram_webhook_url.trim();
  if (!webhookUrl) return { ok: false, description: "Telegram webhook URL 未配置" };
  const payload: Record<string, unknown> = { url: webhookUrl };
  if (settings.telegram_webhook_secret.trim()) payload.secret_token = settings.telegram_webhook_secret.trim();
  const setResult = await botCall(settings, "setWebhook", payload);
  if (!setResult.ok) return setResult;
  const info = await botGet(settings, "getWebhookInfo");
  if (!info.ok) return { ok: true, webhook_url: webhookUrl };
  return { ok: true, webhook_url: String(info.result?.url || webhookUrl) };
}

async function createTopic(db: D1Database, settings: Settings, sessionId: string): Promise<TgResult> {
  if (!settings.telegram_enabled) return { ok: false, description: "Telegram 同步未开启" };
  const groupId = settings.telegram_group_id.trim();
  if (!groupId) return { ok: false, description: "Telegram 群ID未配置" };
  const topicName = `会话 ${sessionId.slice(0, 20)}`;
  const created = await botCall(settings, "createForumTopic", { chat_id: groupId, name: topicName });
  if (!created.ok || !created.result) return created;
  const threadId = Number(created.result.message_thread_id);
  await upsertBridge(db, sessionId, groupId, threadId, topicName, "active");
  await botCall(settings, "sendMessage", {
    chat_id: groupId,
    message_thread_id: threadId,
    text: "有新的顾客咨询，请及时处理。",
  });
  return { ok: true, thread_id: threadId, topic_name: topicName, group_id: groupId };
}

async function ensureTopic(db: D1Database, sessionId: string): Promise<TgResult> {
  const settings = await loadSettings(db);
  const bridge = await getBridgeBySession(db, sessionId);
  if (!bridge) return createTopic(db, settings, sessionId);
  if (bridge.status === "active") return { ok: true, thread_id: bridge.tg_thread_id, group_id: bridge.tg_chat_id };
  const reopened = await botCall(settings, "reopenForumTopic", {
    chat_id: bridge.tg_chat_id,
    message_thread_id: bridge.tg_thread_id,
  });
  if (reopened.ok) {
    await setBridgeStatus(db, sessionId, "active");
    return { ok: true, thread_id: bridge.tg_thread_id, group_id: bridge.tg_chat_id };
  }
  return createTopic(db, settings, sessionId);
}

async function forwardText(db: D1Database, sessionId: string, text: string): Promise<TgResult> {
  const active = await ensureTopic(db, sessionId);
  if (!active.ok || !active.group_id || !active.thread_id) return active;
  const settings = await loadSettings(db);
  const sent = await botCall(settings, "sendMessage", {
    chat_id: active.group_id,
    message_thread_id: active.thread_id,
    text,
  });
  if (sent.ok) return sent;
  const err = (sent.description || "").toLowerCase();
  if (err.includes("thread") || err.includes("topic")) {
    await setBridgeStatus(db, sessionId, "closed");
    const retry = await ensureTopic(db, sessionId);
    if (retry.ok && retry.group_id && retry.thread_id) {
      return botCall(settings, "sendMessage", {
        chat_id: retry.group_id,
        message_thread_id: retry.thread_id,
        text,
      });
    }
  }
  return sent;
}

export async function forwardCustomerMessage(db: D1Database, sessionId: string, text: string): Promise<TgResult> {
  const settings = await loadSettings(db);
  if (!settings.telegram_enabled) return { ok: true, skipped: true };
  return forwardText(db, sessionId, `[顾客] ${text}`);
}

export async function forwardAssistantMessage(db: D1Database, sessionId: string, text: string, prefix = "[AI]"): Promise<TgResult> {
  const settings = await loadSettings(db);
  if (!settings.telegram_enabled) return { ok: true, skipped: true };
  return forwardText(db, sessionId, `${prefix} ${text}`);
}

export async function forwardCustomerPhoto(db: D1Database, sessionId: string, filename: string, bytes: Uint8Array, caption = ""): Promise<TgResult> {
  const settings = await loadSettings(db);
  if (!settings.telegram_enabled) return { ok: true, skipped: true };
  const token = settings.telegram_bot_token.trim();
  if (!token) return { ok: false, description: "Telegram bot token 未配置" };
  const label = caption ? `[顾客图片] ${caption}` : "[顾客图片]";
  const send = async (groupId: string, threadId: number): Promise<TgResult> => {
    const form = new FormData();
    form.append("chat_id", groupId);
    form.append("message_thread_id", String(threadId));
    form.append("caption", label);
    form.append("photo", new Blob([bytes]), filename);
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", body: form });
      const data = await response.json() as { ok?: boolean; description?: string; result?: Record<string, unknown> };
      if (!data.ok) return { ok: false, description: data.description || "Telegram API 调用失败" };
      return { ok: true, result: data.result };
    } catch (error) {
      return { ok: false, description: `Telegram API 异常: ${String(error)}` };
    }
  };
  const active = await ensureTopic(db, sessionId);
  if (!active.ok || !active.group_id || !active.thread_id) return active;
  const sent = await send(active.group_id, active.thread_id);
  if (sent.ok) return sent;
  const err = (sent.description || "").toLowerCase();
  if (err.includes("thread") || err.includes("topic")) {
    await setBridgeStatus(db, sessionId, "closed");
    const retry = await ensureTopic(db, sessionId);
    if (retry.ok && retry.group_id && retry.thread_id) return send(retry.group_id, retry.thread_id);
  }
  return sent;
}

export async function downloadTelegramFile(db: D1Database, fileId: string): Promise<{ ok: boolean; description?: string; content?: Uint8Array; file_path?: string }> {
  const settings = await loadSettings(db);
  const token = settings.telegram_bot_token.trim();
  if (!token) return { ok: false, description: "Telegram bot token 未配置" };
  if (!fileId) return { ok: false, description: "缺少 file_id" };
  const info = await botGet(settings, "getFile", { file_id: fileId });
  if (!info.ok) return info;
  const filePath = String(info.result?.file_path || "");
  if (!filePath) return { ok: false, description: "未获取到 file_path" };
  try {
    const response = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
    if (!response.ok) return { ok: false, description: `文件下载失败: HTTP ${response.status}` };
    return { ok: true, content: new Uint8Array(await response.arrayBuffer()), file_path: filePath };
  } catch (error) {
    return { ok: false, description: `文件下载异常: ${String(error)}` };
  }
}

export async function forwardHumanTakeoverNotice(): Promise<TgResult> {
  return { ok: true, skipped: true, reason: "human_takeover_notice_disabled" };
}

export async function closeTopicForSession(db: D1Database, sessionId: string): Promise<TgResult> {
  const bridge = await getBridgeBySession(db, sessionId);
  if (!bridge) return { ok: true, skipped: true };
  const settings = await loadSettings(db);
  await botCall(settings, "closeForumTopic", {
    chat_id: bridge.tg_chat_id,
    message_thread_id: bridge.tg_thread_id,
  });
  await setBridgeStatus(db, sessionId, "closed");
  return { ok: true };
}

export async function isUpdateProcessed(db: D1Database, updateId: number): Promise<boolean> {
  const row = await db.prepare("SELECT update_id FROM telegram_updates WHERE update_id = ?").bind(updateId).first();
  return Boolean(row);
}

export async function markProcessedUpdate(db: D1Database, updateId: number): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO telegram_updates (update_id) VALUES (?)").bind(updateId).run();
}

export { getBridgeByThread };
