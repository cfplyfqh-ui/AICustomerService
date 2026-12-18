import type { Hono } from "hono";
import { readUser } from "../auth";
import { handoffLabel } from "../assist";
import { getHistorySession, listHistoryMessages, listHistorySessions } from "../db";
import { HISTORY_MESSAGE_PAGE, HISTORY_PAGE_SIZE, historyBeforeId, historyPage, historyQuery } from "../history";
import { isSafeSessionId, previewText, safeMediaPath, visitorLabel } from "../inbox";
import { mediaUrl } from "../media";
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

export function registerHistory(app: App): void {
  app.get("/admin/api/history/sessions", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const query = historyQuery(c.req.query("q") || "");
    const page = historyPage(c.req.query("page") || "1");
    const listed = await listHistorySessions(c.env.DB, query, page, HISTORY_PAGE_SIZE);
    const pages = Math.max(1, Math.ceil(listed.total / HISTORY_PAGE_SIZE));
    return c.json({
      code: 200,
      data: {
        total: listed.total,
        page: listed.page,
        pages,
        query,
        sessions: listed.sessions.map((item) => ({
          session_id: item.session_id,
          label: visitorLabel(item.session_id),
          status: item.status,
          updated_at: item.updated_at,
          message_count: item.message_count,
          preview: previewText(item.last_type, item.last_content),
        })),
      },
    });
  });

  app.get("/admin/api/history/messages", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const sessionId = (c.req.query("session_id") || "").trim();
    if (!isSafeSessionId(sessionId)) return c.json({ code: 400, msg: "无效会话" });
    const meta = await getHistorySession(c.env.DB, sessionId);
    if (!meta) return c.json({ code: 404, msg: "会话不存在" });
    const beforeId = historyBeforeId(c.req.query("before_id") || "0");
    const history = await listHistoryMessages(c.env.DB, sessionId, beforeId, HISTORY_MESSAGE_PAGE);
    return c.json({
      code: 200,
      data: {
        label: visitorLabel(sessionId),
        status: meta.status,
        reason_label: meta.status === "human" ? handoffLabel(meta.handoff_reason) : "",
        updated_at: meta.updated_at,
        message_count: history.message_count,
        has_older: history.has_older,
        messages: history.messages.map(presentMessage),
      },
    });
  });
}
