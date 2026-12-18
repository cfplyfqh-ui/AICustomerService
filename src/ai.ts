import type { D1Database } from "@cloudflare/workers-types";
import { buildRulePrompt, chunkLabel, composeHandoff, extractToolMarker, matchFaq } from "./assist";
import {
  getMessagesRange,
  getRecentChatMessages,
  getSessionMemory,
  listEnabledFaqs,
  loadKbText,
  loadSettings,
  saveSettings,
  updateSessionMemory,
} from "./db";
import { detectIntent } from "./intent";
import { retrieveContextFromText } from "./rag";
import { callAssistantTool, enabledTools, toolForMessage } from "./tools";
import type { AiResult, Settings } from "./types";
import { beijingParts } from "./util";

const DASHSCOPE_URL = "https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation";
const NO_ANSWER_SENTINEL = "[[NO_ANSWER]]";
const POLICY_SENTINEL = "[[POLICY]]";
const MODEL_TIMEOUT_MS = 20000;

function result(reply: string, answered = true, reason = "", extra: Partial<AiResult> = {}): AiResult {
  return { reply, answered, reason, handoff: false, source: "bot", detail: "", ...extra };
}

function buildOpenAiUrl(apiBase: string): string {
  const base = (apiBase || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

async function readBody(response: Response): Promise<{ json: Record<string, unknown> | null; text: string }> {
  const text = await response.text();
  try {
    return { json: JSON.parse(text) as Record<string, unknown>, text };
  } catch {
    return { json: null, text };
  }
}

async function updateApiStatus(db: D1Database, status: string, message: string): Promise<void> {
  const settings = await loadSettings(db);
  settings.last_api_status = status;
  settings.last_api_message = message;
  settings.last_api_checked_at = beijingParts().stamp;
  await saveSettings(db, settings);
}

async function postJson(url: string, headers: Record<string, string>, payload: unknown): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function callDashscope(db: D1Database, apiKey: string, model: string, systemPrompt: string, userPrompt: string): Promise<string> {
  let response: Response;
  try {
    response = await postJson(DASHSCOPE_URL, {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    }, {
      model: model || "qwen-plus",
      input: { messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }] },
      parameters: { temperature: 0.2 },
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    await updateApiStatus(db, timedOut ? "warn" : "error", timedOut ? "通义接口超时" : `通义请求异常: ${String(error)}`);
    return timedOut ? "AI 接口响应超时，请稍后再试。" : "AI 服务暂时不可用，请稍后再试。";
  }
  const body = await readBody(response);
  if (response.status === 401) {
    await updateApiStatus(db, "error", "通义 API Key 无效");
    return "通义 API Key 无效，请检查配置。";
  }
  if (response.status === 429) {
    await updateApiStatus(db, "warn", "请求过于频繁");
    return "请求过于频繁，请稍后再试。";
  }
  if (response.status === 402 || body.text.includes("Insufficient")) {
    await updateApiStatus(db, "balance_low", "余额不足");
    return "AI 账户余额不足，请充值后再试。";
  }
  if (response.status !== 200) {
    await updateApiStatus(db, "error", `通义调用失败: ${response.status}`);
    console.log("[dashscope] 调用失败 status=", response.status, "body=", body.text.slice(0, 500));
    return "AI 服务暂时不可用，请稍后再试。";
  }
  const output = (body.json?.output || {}) as { text?: string };
  if (!output.text) {
    await updateApiStatus(db, "error", "通义返回结构异常");
    return "暂时无法生成回复，请稍后再试。";
  }
  await updateApiStatus(db, "ok", "API 调用正常");
  return output.text;
}

async function callOpenAi(db: D1Database, apiKey: string, apiBase: string, model: string, systemPrompt: string, userPrompt: string): Promise<string> {
  const url = buildOpenAiUrl(apiBase);
  if (!url) {
    await updateApiStatus(db, "error", "未配置 api_base");
    return "请在后台配置 OpenAI 兼容接口地址（api_base）。";
  }
  let response: Response;
  try {
    response = await postJson(url, {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    }, {
      model,
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }],
      temperature: 0.2,
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    await updateApiStatus(db, timedOut ? "warn" : "error", timedOut ? "OpenAI 兼容接口超时" : `OpenAI 兼容请求异常: ${String(error)}`);
    return timedOut ? "AI 接口响应超时，请稍后再试。" : "AI 服务暂时不可用，请稍后再试。";
  }
  const body = await readBody(response);
  if (response.status === 401) {
    await updateApiStatus(db, "error", "API Key 无效");
    return "API Key 无效，请检查配置。";
  }
  if (response.status === 402 || body.text.includes("Insufficient")) {
    await updateApiStatus(db, "balance_low", "余额不足");
    return "AI 账户余额不足，请充值后再试。";
  }
  if (response.status === 429) {
    await updateApiStatus(db, "warn", "请求过于频繁");
    return "请求过于频繁，请稍后再试。";
  }
  if (response.status !== 200) {
    await updateApiStatus(db, "error", `OpenAI 兼容调用失败: ${response.status}`);
    console.log("[openai] 调用失败 status=", response.status, "body=", body.text.slice(0, 500));
    return "AI 服务暂时不可用，请稍后再试。";
  }
  try {
    const choices = body.json?.choices as { message?: { content?: string } }[];
    const reply = choices?.[0]?.message?.content || "";
    if (!reply) throw new Error("empty");
    await updateApiStatus(db, "ok", "API 调用正常");
    return reply;
  } catch {
    await updateApiStatus(db, "error", "返回结构不符合预期");
    return "暂时无法生成回复，请稍后再试。";
  }
}

async function callModel(db: D1Database, settings: Settings, systemPrompt: string, userPrompt: string): Promise<string> {
  if (settings.provider === "openai_compatible") {
    return callOpenAi(db, settings.api_key, settings.api_base, settings.model, systemPrompt, userPrompt);
  }
  return callDashscope(db, settings.api_key, settings.model, systemPrompt, userPrompt);
}

function dialogLines(items: { role?: string; content?: string }[]): string[] {
  const lines: string[] = [];
  for (const item of items) {
    const role = (item.role || "").trim().toLowerCase();
    const content = (item.content || "").trim();
    if (!content) continue;
    if (role === "user") lines.push(`顾客：${content}`);
    else if (role === "assistant") lines.push(`客服：${content}`);
  }
  return lines;
}

async function summarizeChunk(db: D1Database, settings: Settings, oldSummary: string, lines: string[]): Promise<string> {
  if (!lines.length) return oldSummary || "";
  const maxChars = Math.max(80, Math.min(1000, Number(settings.memory_summary_max_chars || 200)));
  const summary = (await callModel(
    db,
    settings,
    "你是客服会话记忆压缩器。请把会话内容压缩成结构化中文摘要，供后续客服回答使用。只保留与商品、规格、价格、吃法、配送、售后、用户偏好相关的信息。删除寒暄、重复、无效信息。" + `输出控制在${maxChars}字以内。`,
    `【已有摘要】\n${oldSummary || "（无）"}\n\n【新增对话片段】\n${lines.join("\n")}\n\n请输出更新后的完整摘要。`,
  )).trim();
  if (!summary) return oldSummary || "";
  return summary.slice(0, Math.max(120, Math.min(2000, maxChars * 3)));
}

async function ensureLongTermMemory(db: D1Database, settings: Settings, sessionId: string, keepRecent: number): Promise<{ memory_summary: string; recent_history: string }> {
  if (!sessionId) return { memory_summary: "", recent_history: "" };
  keepRecent = Math.max(2, Math.min(20, keepRecent));
  const recentItems = await getRecentChatMessages(db, sessionId, keepRecent);
  const recentHistory = dialogLines(recentItems).join("\n");
  const cutoffId = recentItems.length ? Number(recentItems[0].id) - 1 : 0;
  const memory = await getSessionMemory(db, sessionId);
  if (cutoffId <= 0 || memory.memory_upto_message_id >= cutoffId) {
    return { memory_summary: memory.memory_summary, recent_history: recentHistory };
  }
  const toSummarize = await getMessagesRange(db, sessionId, memory.memory_upto_message_id, cutoffId, 200);
  const lines = dialogLines(toSummarize);
  if (!lines.length) return { memory_summary: memory.memory_summary, recent_history: recentHistory };
  const summary = await summarizeChunk(db, settings, memory.memory_summary, lines);
  await updateSessionMemory(db, sessionId, summary, cutoffId);
  return { memory_summary: summary, recent_history: recentHistory };
}

function enhancedQuery(content: string, historyText: string, tailChars: number): string {
  if (!historyText) return content;
  const tail = historyText.slice(-Math.max(100, Math.min(2000, tailChars)));
  return `${content}\n\n对话上下文（用于补充检索主题）:\n${tail}`;
}

export async function testApiStatus(db: D1Database): Promise<string> {
  const settings = await loadSettings(db);
  if (!settings.ai_enabled) {
    await updateApiStatus(db, "off", "AI 开关已关闭");
    return "AI 开关已关闭";
  }
  if (!settings.api_key) {
    await updateApiStatus(db, "error", "未配置 API Key");
    return "未配置 API Key";
  }
  const reply = await callModel(db, settings, "你是测试助手", "请回复：ok");
  return `检测完成: ${reply}`;
}

function ruleNote(settings: Settings): string {
  const used = [
    settings.guardrails_text.trim() ? "禁止事项" : "",
    settings.guidelines_text.trim() ? "回复语气" : "",
    settings.scenarios_text.trim() ? "场景步骤" : "",
  ].filter(Boolean);
  return used.length ? `规则：${used.join("、")}` : "";
}

async function finishTool(
  settings: Settings,
  name: "order" | "logistics",
  query: string,
  sessionId: string,
): Promise<AiResult> {
  const label = name === "order" ? "订单查询" : "物流查询";
  const tool = await callAssistantTool(settings, name, query, sessionId);
  if (tool.ok && tool.handoff) {
    return result(tool.reply, true, "cannot_answer", { handoff: true, source: name, detail: label });
  }
  if (tool.ok) return result(tool.reply, true, name, { source: name, detail: label });
  return result(composeHandoff(settings.handoff_message, settings.human_service_url), true, "tool_failed", {
    handoff: true,
    source: name,
    detail: label,
  });
}

export async function aiReply(db: D1Database, content: string, sessionId = "", options: { dryRun?: boolean } = {}): Promise<AiResult> {
  try {
    const settings = await loadSettings(db);
    if (!settings.ai_enabled) return result("", false, "ai_disabled", { detail: "AI 开关已关闭" });
    const intent = detectIntent(content, settings.intent_rules_text);
    console.log("[intent]", intent);
    if (intent === "greeting") return result("你好！有什么可以帮到你的吗？", true, "greeting", { detail: "问候" });
    if (intent === "service") {
      return result(composeHandoff(settings.handoff_message, settings.human_service_url), true, "customer_requested", {
        handoff: true,
        detail: "顾客要求人工",
      });
    }
    const faqHit = matchFaq(content, await listEnabledFaqs(db));
    if (faqHit) {
      return result(faqHit.faq.answer.trim(), true, "faq", { source: "faq", detail: faqHit.faq.question });
    }
    const memorySession = options.dryRun ? "" : sessionId;
    const directTool = toolForMessage(settings, content);
    if (directTool) return finishTool(settings, directTool, content, memorySession);
    if (!settings.api_key) {
      await updateApiStatus(db, "error", "未配置 API Key");
      return result("AI 配置缺失：请在后台填写 API Key。", true, "missing_key", { detail: "未配置 API Key" });
    }

    const now = beijingParts();
    const weekdayMap: Record<string, string> = {
      Monday: "星期一", Tuesday: "星期二", Wednesday: "星期三", Thursday: "星期四",
      Friday: "星期五", Saturday: "星期六", Sunday: "星期日",
    };
    const timeContext = `当前北京时间：${now.dateLine}，${weekdayMap[now.weekday] || now.weekday}。`;
    let longMemory = "";
    let recentHistory = "";
    if (settings.memory_enabled) {
      const memory = await ensureLongTermMemory(db, settings, memorySession, settings.memory_keep_recent_messages);
      longMemory = memory.memory_summary;
      recentHistory = memory.recent_history;
    } else if (memorySession) {
      try {
        recentHistory = dialogLines(await getRecentChatMessages(db, memorySession, settings.memory_history_window)).join("\n");
      } catch (error) {
        console.log("[history] 获取会话历史失败:", String(error));
      }
    }
    const historyText = longMemory
      ? (recentHistory ? `长期摘要：${longMemory}\n\n近期对话：\n${recentHistory}` : `长期摘要：${longMemory}`)
      : recentHistory;
    const retrieved = retrieveContextFromText(
      enhancedQuery(content, historyText, settings.memory_rag_tail_chars),
      await loadKbText(db),
    );
    const handoff = (reason: string, detail: string) => result(
      composeHandoff(settings.handoff_message, settings.human_service_url),
      true,
      reason,
      { handoff: true, detail },
    );
    if (!retrieved) {
      console.log("[rag] 未命中知识库，转人工");
      return handoff("missing_knowledge", "知识库未命中");
    }
    console.log("[rag] 命中知识库，携带上下文");
    const tools = enabledTools(settings);
    const systemPrompt = buildRulePrompt(settings.guardrails_text, settings.guidelines_text, settings.scenarios_text, tools);
    const parts = [`【知识库片段】\n${retrieved}`];
    if (longMemory) parts.push(`【长期会话摘要】\n${longMemory}`);
    if (recentHistory) parts.push(`【近期会话原文】\n${recentHistory}`);
    parts.push(`【时间信息】\n${timeContext}`, `【用户问题】\n${content}`);
    const reply = await callModel(db, settings, systemPrompt, parts.join("\n\n"));
    console.log("[ai_reply]", reply.slice(0, 80));
    const marker = extractToolMarker(reply);
    if (marker) return finishTool(settings, marker, content, memorySession);
    const detail = [chunkLabel(retrieved), ruleNote(settings)].filter(Boolean).join("；");
    if (reply.includes(POLICY_SENTINEL)) return handoff("policy", detail || "超出回答范围");
    if (!reply.trim() || reply.includes(NO_ANSWER_SENTINEL)) return handoff("cannot_answer", detail || "无法准确回答");
    return result(reply, true, "model", { detail });
  } catch (error) {
    await updateApiStatus(db, "error", `运行异常: ${String(error)}`);
    console.log("[ai_reply] 异常:", String(error));
    return result("抱歉，处理你的问题时出现了问题，请稍后再试。", true, "error");
  }
}
