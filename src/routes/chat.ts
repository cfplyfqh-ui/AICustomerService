import type { Hono } from "hono";
import { aiReply } from "../ai";
import { addChatMessage, ensureChatSession, getChatHistory, getChatSessionStatus, setChatSessionStatus, touchPresence } from "../db";
import { readForm, readJson } from "../http";
import { detectImageExt, imageTooLarge, mediaUrl, saveImage } from "../media";
import { closeTopicForSession, forwardAssistantMessage, forwardCustomerMessage, forwardCustomerPhoto, forwardHumanTakeoverNotice } from "../telegram";
import { loadSettings } from "../db";
import type { Env } from "../types";

type App = Hono<{ Bindings: Env }>;

export function registerChat(app: App): void {
  app.post("/api/web_chat", async (c) => {
    const data = await readJson(c);
    const message = String(data.message || "").trim();
    const sessionId = typeof data.session_id === "string" ? data.session_id : "default_session";
    console.log(`DEBUG web_chat [session: ${sessionId}] message: ${message}`);
    if (!message) return c.json({ code: 400, msg: "Empty message" });
    await ensureChatSession(c.env.DB, sessionId);
    await touchPresence(c.env.DB, sessionId);
    const userMessageId = await addChatMessage(c.env.DB, sessionId, "user", message, "web");
    await forwardCustomerMessage(c.env.DB, sessionId, message);
    if (await getChatSessionStatus(c.env.DB, sessionId) === "human") {
      return c.json({
        code: 200,
        data: { reply: "", answered: true, user_message_id: userMessageId, reply_message_id: 0 },
      });
    }
    const result = await aiReply(c.env.DB, message, sessionId);
    if (result.answered && result.reply) {
      const replyMessageId = await addChatMessage(c.env.DB, sessionId, "assistant", result.reply, "bot");
      await forwardAssistantMessage(c.env.DB, sessionId, result.reply);
      return c.json({
        code: 200,
        data: { reply: result.reply, answered: true, user_message_id: userMessageId, reply_message_id: replyMessageId },
      });
    }
    await forwardHumanTakeoverNotice();
    return c.json({
      code: 200,
      data: { reply: "", answered: false, user_message_id: userMessageId, reply_message_id: 0 },
    });
  });

  app.post("/api/web_chat/upload", async (c) => {
    const form = await readForm(c);
    const sessionId = typeof form.session_id === "string" ? form.session_id.trim() : "";
    if (!sessionId) return c.json({ code: 400, msg: "Missing session_id" });
    const file = form.file;
    if (!(file instanceof File) || !file.name) return c.json({ code: 400, msg: "未收到图片文件" });
    const data = new Uint8Array(await file.arrayBuffer());
    if (!data.byteLength) return c.json({ code: 400, msg: "图片内容为空" });
    if (imageTooLarge(data.byteLength)) return c.json({ code: 400, msg: "图片过大，请上传 5MB 以内的图片" });
    const ext = detectImageExt(file.name, file.type, data);
    if (!ext) return c.json({ code: 400, msg: "仅支持 jpg / png / gif / webp 图片" });
    const rel = await saveImage(c.env.MEDIA, data, ext);
    await ensureChatSession(c.env.DB, sessionId);
    await touchPresence(c.env.DB, sessionId);
    const messageId = await addChatMessage(c.env.DB, sessionId, "user", "", "web", "image", rel);
    try {
      await forwardCustomerPhoto(c.env.DB, sessionId, rel.split("/").pop() || "image.jpg", data);
    } catch (error) {
      console.log("[upload] 转发图片到 Telegram 失败:", String(error));
    }
    return c.json({ code: 200, data: { message_id: messageId, media_url: mediaUrl(rel) } });
  });

  app.get("/media/*", async (c) => {
    const rel = decodeURIComponent(c.req.path.replace(/^\/media\//, ""));
    const ext = rel.includes(".") ? rel.split(".").pop()?.toLowerCase() || "" : "";
    if (!rel || rel.includes("..") || rel.includes("\\") || !["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) {
      return c.notFound();
    }
    const object = await c.env.MEDIA.get(rel);
    if (!object) return c.notFound();
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("Cache-Control", "public, max-age=86400");
    headers.set("Access-Control-Allow-Origin", "*");
    return new Response(object.body, { headers });
  });

  app.get("/api/web_chat/config", async (c) => {
    const settings = await loadSettings(c.env.DB);
    return c.json({
      code: 200,
      data: {
        position: settings.widget_position,
        offset_x: settings.widget_offset_x,
        offset_y: settings.widget_offset_y,
      },
    });
  });

  app.post("/api/web_chat/session/init", async (c) => {
    const data = await readJson(c);
    const sessionId = String(data.session_id || "").trim();
    if (!sessionId) return c.json({ code: 400, msg: "Missing session_id" });
    await ensureChatSession(c.env.DB, sessionId);
    await touchPresence(c.env.DB, sessionId);
    return c.json({ code: 200, msg: "ok" });
  });

  app.get("/api/web_chat/history", async (c) => {
    const sessionId = (c.req.query("session_id") || "").trim();
    if (!sessionId) return c.json({ code: 400, msg: "Missing session_id" });
    const afterId = Number.parseInt(c.req.query("after_id") || "0", 10) || 0;
    await ensureChatSession(c.env.DB, sessionId);
    await touchPresence(c.env.DB, sessionId);
    const messages = (await getChatHistory(c.env.DB, sessionId, afterId, 200)).map((item) => ({
      ...item,
      media_url: item.media_url ? mediaUrl(item.media_url) : "",
    }));
    return c.json({ code: 200, data: { messages } });
  });

  app.post("/api/web_chat/session/close", async (c) => {
    const data = await readJson(c);
    const sessionId = String(data.session_id || "").trim();
    if (!sessionId) return c.json({ code: 400, msg: "Missing session_id" });
    await ensureChatSession(c.env.DB, sessionId);
    await setChatSessionStatus(c.env.DB, sessionId, "closed");
    await closeTopicForSession(c.env.DB, sessionId);
    return c.json({ code: 200, msg: "ok" });
  });

  app.post("/api/web_chat/session/reopen", async (c) => {
    const data = await readJson(c);
    const sessionId = String(data.session_id || "").trim();
    if (!sessionId) return c.json({ code: 400, msg: "Missing session_id" });
    await ensureChatSession(c.env.DB, sessionId);
    await setChatSessionStatus(c.env.DB, sessionId, "active");
    return c.json({ code: 200, msg: "ok" });
  });
}
