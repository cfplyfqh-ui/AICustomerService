import type { Hono } from "hono";
import { aiReply } from "../ai";
import { handoffLabel } from "../assist";
import { readUser } from "../auth";
import {
  approveFaqSuggestion,
  deleteFaq,
  dismissFaqSuggestion,
  extractFaqSuggestions,
  insertFaq,
  listFaqs,
  listFaqSuggestions,
  setFaqEnabled,
} from "../db";
import { readJson } from "../http";
import type { Env } from "../types";

type App = Hono<{ Bindings: Env }>;

function text(value: unknown, max: number): string {
  return String(value || "").replace(/\u0000/g, "").trim().slice(0, max);
}

function keywordWarning(keywords: string): string {
  const short = keywords.split(/[,，]/).map((item) => item.trim()).filter((item) => item && item.length < 2);
  return short.length ? "少于 2 个字的关键词不会参与匹配" : "";
}

export function registerKnowledge(app: App): void {
  app.get("/admin/api/faqs", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const [faqs, suggestions] = await Promise.all([
      listFaqs(c.env.DB),
      listFaqSuggestions(c.env.DB),
    ]);
    return c.json({ code: 200, data: { faqs, suggestions } });
  });

  app.post("/admin/api/faqs", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const question = text(body.question, 200);
    const answer = text(body.answer, 2000);
    const keywords = text(body.keywords, 200);
    if (question.length < 2) return c.json({ code: 400, msg: "问题至少 2 个字" });
    if (answer.length < 1) return c.json({ code: 400, msg: "请填写答案" });
    const id = await insertFaq(c.env.DB, question, answer, keywords);
    return c.json({ code: 200, data: { id, warning: keywordWarning(keywords) } });
  });

  app.post("/admin/api/faqs/toggle", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return c.json({ code: 400, msg: "无效问答" });
    await setFaqEnabled(c.env.DB, id, Boolean(body.enabled));
    return c.json({ code: 200, data: { id } });
  });

  app.post("/admin/api/faqs/delete", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return c.json({ code: 400, msg: "无效问答" });
    await deleteFaq(c.env.DB, id);
    return c.json({ code: 200, data: { id } });
  });

  app.post("/admin/api/faq-suggestions/extract", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const added = await extractFaqSuggestions(c.env.DB);
    return c.json({ code: 200, data: { added } });
  });

  app.post("/admin/api/faq-suggestions/approve", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return c.json({ code: 400, msg: "无效候选" });
    const faqId = await approveFaqSuggestion(c.env.DB, id);
    if (!faqId) return c.json({ code: 404, msg: "候选不存在或已处理" });
    return c.json({ code: 200, data: { faq_id: faqId } });
  });

  app.post("/admin/api/faq-suggestions/dismiss", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return c.json({ code: 400, msg: "无效候选" });
    await dismissFaqSuggestion(c.env.DB, id);
    return c.json({ code: 200, data: { id } });
  });

  app.post("/admin/api/playground", async (c) => {
    if (!await readUser(c)) return c.json({ code: 401, msg: "未登录" }, 401);
    const body = await readJson(c);
    const message = text(body.message, 500);
    if (message.length < 1) return c.json({ code: 400, msg: "请输入一句顾客的话" });
    const outcome = await aiReply(c.env.DB, message, "", { dryRun: true });
    return c.json({
      code: 200,
      data: {
        reply: outcome.reply,
        answered: Boolean(outcome.reply),
        handoff: outcome.handoff,
        reason: outcome.reason,
        reason_label: handoffLabel(outcome.reason),
        source: outcome.source,
        detail: outcome.detail,
      },
    });
  });
}
