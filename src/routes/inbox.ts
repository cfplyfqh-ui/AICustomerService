import type { Hono } from "hono";
import { readUser } from "../auth";
import { handoffLabel } from "../assist";
import { addChatMessage, clearHandoff, ensureChatSession, getChatHistory, getChatSessionMeta, getRecentChatMessages, listOnlineVisitors, markHandoff } from "../db";
import { readJson } from "../http";
import { isSafeSessionId, ONLINE_SECONDS, previewText, safeMediaPath, visitorLabel } from "../inbox";
import { mediaUrl } from "../media";
import { forwardAssistantMessage } from "../telegram";
import type { ChatMessage, Env } from "../types";

type App = Hono<{ Bindings: Env }>;

function presentMessage(item: ChatMessage) {
  const media = item.msg_type === "image" ? safeMediaPath(mediaUrl(item.media_url || "")) : "";
  return {
    id: item.id,
    role: item.role,
    source: item.source,
    msg_type: media ? "image" : "text",
    content: item.content || "",
    media_url: media,
    created_at: item.created_at,
  };
}

export function registerInbox(app: App): void {
  app.get("/admin/api/inbox/online", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const visitors = await listOnlineVisitors(c.env.DB, ONLINE_SECONDS);
    return c.json({
      code: 200,
      data: {
        visitors: visitors.map((item) => ({
          session_id: item.session_id,
          label: visitorLabel(item.session_id),
          status: item.status || "active",
          last_seen_at: item.last_seen_at,
          preview: previewText(item.last_type, item.last_content),
          reason_label: item.status === "human" ? handoffLabel(item.handoff_reason) : "",
          waiting: item.last_role === "user",
        })),
      },
    });
  });

  app.get("/admin/api/inbox/messages", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const sessionId = (c.req.query("session_id") || "").trim();
    if (!isSafeSessionId(sessionId)) return c.json({ code: 400, msg: "无效会话" });
    const meta = await getChatSessionMeta(c.env.DB, sessionId);
    if (!meta) return c.json({ code: 404, msg: "会话不存在" });
    const afterId = Number.parseInt(c.req.query("after_id") || "0", 10) || 0;
    const rows = afterId > 0
      ? await getChatHistory(c.env.DB, sessionId, afterId, 100)
      : await getRecentChatMessages(c.env.DB, sessionId, 200);
    return c.json({
      code: 200,
      data: {
        status: meta.status,
        reason_label: meta.status === "human" ? handoffLabel(meta.handoff_reason) : "",
        label: visitorLabel(sessionId),
        messages: rows.map(presentMessage),
      },
    });
  });

  app.post("/admin/api/inbox/send", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const sessionId = String(body.session_id || "").trim();
    const content = String(body.content || "").replace(/\u0000/g, "").trim();
    if (!isSafeSessionId(sessionId)) return c.json({ code: 400, msg: "无效会话" });
    if (!content) return c.json({ code: 400, msg: "请输入消息" });
    if (content.length > 2000) return c.json({ code: 400, msg: "消息不能超过 2000 字" });
    const meta = await getChatSessionMeta(c.env.DB, sessionId);
    if (!meta) return c.json({ code: 404, msg: "会话不存在" });
    await ensureChatSession(c.env.DB, sessionId);
    const messageId = await addChatMessage(c.env.DB, sessionId, "assistant", content, "staff");
    await markHandoff(c.env.DB, sessionId, "agent_takeover");
    try {
      await forwardAssistantMessage(c.env.DB, sessionId, content, "[客服]");
    } catch (error) {
      console.log("[inbox] 转发客服消息失败:", String(error));
    }
    return c.json({ code: 200, data: { message_id: messageId, status: "human" } });
  });

  app.post("/admin/api/inbox/release", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const sessionId = String(body.session_id || "").trim();
    if (!isSafeSessionId(sessionId)) return c.json({ code: 400, msg: "无效会话" });
    const meta = await getChatSessionMeta(c.env.DB, sessionId);
    if (!meta) return c.json({ code: 404, msg: "会话不存在" });
    await clearHandoff(c.env.DB, sessionId);
    return c.json({ code: 200, data: { status: "active" } });
  });
}
