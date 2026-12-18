import type { Hono } from "hono";
import { aiReply } from "../ai";
import {
  addChatMessage,
  ensureChatSession,
  getChatSessionStatus,
  loadSettings,
  persistAiResult,
  setChatSessionStatus,
} from "../db";
import { douyinText, sendDouyinMessage, verifyDouyinRequest } from "../douyin";
import { readJson } from "../http";
import { detectImageExt, saveImage } from "../media";
import {
  downloadTelegramFile,
  getBridgeByThread,
  isUpdateProcessed,
  markProcessedUpdate,
} from "../telegram";
import type { Env } from "../types";
import { safeEqual } from "../util";
import { verifyWechatSignature, wechatTextReply, xmlTag } from "../wechat";

type App = Hono<{ Bindings: Env }>;

export function registerPlatforms(app: App): void {
  app.get("/wechat", async (c) => {
    const settings = await loadSettings(c.env.DB);
    const ok = await verifyWechatSignature(
      settings.wechat_token,
      c.req.query("signature") || "",
      c.req.query("timestamp") || "",
      c.req.query("nonce") || "",
    );
    console.log("[verify]", ok ? "success" : "invalid signature");
    if (!ok) return c.text("Invalid signature", 403);
    return c.text(c.req.query("echostr") || "");
  });

  app.post("/wechat", async (c) => {
    try {
      const raw = await c.req.text();
      console.log("[message] raw xml:", raw.slice(0, 1000));
      const msgType = xmlTag(raw, "MsgType").toLowerCase();
      console.log("[message] type=", msgType);
      if (msgType === "text") {
        const userText = xmlTag(raw, "Content").trim();
        const source = xmlTag(raw, "FromUserName");
        const account = xmlTag(raw, "ToUserName");
        const sessionId = `wechat_${source}`;
        await ensureChatSession(c.env.DB, sessionId);
        await addChatMessage(c.env.DB, sessionId, "user", userText, "wechat");
        if (await getChatSessionStatus(c.env.DB, sessionId) === "human") return c.text("success");
        const result = await aiReply(c.env.DB, userText, sessionId);
        await persistAiResult(c.env.DB, sessionId, result);
        if (!result.reply) return c.text("success");
        return c.body(wechatTextReply(source, account, result.reply), 200, {
          "Content-Type": "application/xml; charset=utf-8",
        });
      }
      if (msgType === "event" && xmlTag(raw, "Event").toLowerCase() === "subscribe") {
        return c.body(wechatTextReply(xmlTag(raw, "FromUserName"), xmlTag(raw, "ToUserName"), "欢迎关注！我是 AI 助手，有什么可以帮你？"), 200, {
          "Content-Type": "application/xml; charset=utf-8",
        });
      }
      return c.text("success");
    } catch (error) {
      console.log("[message] exception:", String(error));
      return c.text("success");
    }
  });

  app.post("/douyin", async (c) => {
    const raw = await c.req.text();
    const settings = await loadSettings(c.env.DB);
    const valid = await verifyDouyinRequest(settings.douyin_app_secret, c.req.header("x-sign") || "", raw);
    if (!valid) {
      console.log("[douyin] 签名验证失败");
      return c.json({ errno: 403, message: "invalid sign" }, 403);
    }
    try {
      const data = raw ? JSON.parse(raw) as Record<string, unknown> : {};
      console.log("[douyin] 收到推送:", JSON.stringify(data).slice(0, 1000));
      if (String(data.msg_type || "") !== "text") return c.json({ errno: 0, message: "ok" });
      const content = douyinText(data.content);
      if (!content) return c.json({ errno: 0, message: "ok" });
      const fromUser = String(data.from_user_id || "");
      const sessionId = `douyin_${fromUser}`;
      await ensureChatSession(c.env.DB, sessionId);
      await addChatMessage(c.env.DB, sessionId, "user", content, "douyin");
      if (!settings.douyin_access_token || !settings.douyin_app_key) return c.json({ errno: 0, message: "ok" });
      if (await getChatSessionStatus(c.env.DB, sessionId) === "human") return c.json({ errno: 0, message: "ok" });
      const result = await aiReply(c.env.DB, content, sessionId);
      await persistAiResult(c.env.DB, sessionId, result);
      if (!result.reply) return c.json({ errno: 0, message: "ok" });
      await sendDouyinMessage(settings, String(data.shop_id || ""), fromUser, result.reply);
      return c.json({ errno: 0, message: "ok" });
    } catch (error) {
      console.log("[douyin] 处理异常:", String(error));
      return c.json({ errno: 0, message: "ok" });
    }
  });

  app.post("/telegram/webhook", async (c) => {
    const settings = await loadSettings(c.env.DB);
    const secret = settings.telegram_webhook_secret.trim();
    if (secret && !safeEqual(c.req.header("X-Telegram-Bot-Api-Secret-Token") || "", secret)) {
      return c.json({ ok: false, msg: "forbidden" }, 403);
    }
    const update = await readJson(c);
    if (update.update_id === undefined || update.update_id === null) return c.json({ ok: true });
    const updateId = Number(update.update_id);
    if (await isUpdateProcessed(c.env.DB, updateId)) return c.json({ ok: true, dedup: true });
    const message = (update.message || update.edited_message || {}) as Record<string, unknown>;
    if (!Object.keys(message).length) {
      await markProcessedUpdate(c.env.DB, updateId);
      return c.json({ ok: true });
    }
    const chat = (message.chat || {}) as { id?: string | number };
    const chatId = String(chat.id || "");
    const text = String(message.text || "").trim();
    const threadId = message.message_thread_id;
    const fromUser = (message.from || {}) as { is_bot?: boolean };
    const photos = Array.isArray(message.photo) ? message.photo as { file_id?: string }[] : [];
    const document = (message.document || {}) as { mime_type?: string; file_id?: string };
    const hasImage = photos.length > 0 || String(document.mime_type || "").toLowerCase().startsWith("image/");
    if (fromUser.is_bot || threadId === undefined || threadId === null || (!text && !hasImage)) {
      await markProcessedUpdate(c.env.DB, updateId);
      return c.json({ ok: true });
    }
    const bridge = await getBridgeByThread(c.env.DB, chatId, Number(threadId));
    if (!bridge) {
      await markProcessedUpdate(c.env.DB, updateId);
      return c.json({ ok: true });
    }
    await ensureChatSession(c.env.DB, bridge.session_id);
    if (await getChatSessionStatus(c.env.DB, bridge.session_id) !== "active") {
      await setChatSessionStatus(c.env.DB, bridge.session_id, "active");
    }
    if (hasImage) {
      const fileId = photos.length ? String(photos[photos.length - 1].file_id || "") : String(document.file_id || "");
      const caption = String(message.caption || "").trim();
      const downloaded = await downloadTelegramFile(c.env.DB, fileId);
      if (downloaded.ok && downloaded.content) {
        const ext = detectImageExt(downloaded.file_path || "", "", downloaded.content) || "jpg";
        const rel = await saveImage(c.env.MEDIA, downloaded.content, ext);
        await addChatMessage(c.env.DB, bridge.session_id, "assistant", "", "telegram", "image", rel);
        if (caption) await addChatMessage(c.env.DB, bridge.session_id, "assistant", caption, "telegram");
      } else {
        console.log("[telegram] 下载管理员图片失败:", downloaded.description);
      }
    } else {
      await addChatMessage(c.env.DB, bridge.session_id, "assistant", text, "telegram");
    }
    await markProcessedUpdate(c.env.DB, updateId);
    return c.json({ ok: true });
  });
}
