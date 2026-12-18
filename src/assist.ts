export interface FaqRecord {
  id: number;
  question: string;
  answer: string;
  keywords: string;
  enabled: number;
}

export interface FaqMatch {
  faq: FaqRecord;
  score: number;
}

const DEFAULT_HANDOFF = "这个问题我暂时无法准确回答，已为您转接人工客服，请稍候。";

export function composeHandoff(message: string, humanUrl = ""): string {
  const text = (message || "").trim() || DEFAULT_HANDOFF;
  const url = humanUrl.trim();
  return url ? `${text}\n${url}` : text;
}

export function matchFaq(question: string, faqs: FaqRecord[]): FaqMatch | null {
  const asked = question.trim().toLowerCase();
  if (asked.length < 2) return null;
  let best: FaqMatch | null = null;
  for (const faq of faqs) {
    if (!faq.enabled || !faq.answer.trim()) continue;
    let score = 0;
    const keywords = faq.keywords.split(/[,，]/).map((item) => item.trim().toLowerCase()).filter((item) => item.length >= 2);
    for (const keyword of keywords) {
      if (asked.includes(keyword)) score += keyword.length;
    }
    const titled = faq.question.trim().toLowerCase();
    if (titled.length >= 2 && (asked.includes(titled) || (titled.includes(asked) && asked.length >= 4))) {
      score += Math.min(titled.length, 24);
    }
    if (score >= 4 && (!best || score > best.score)) best = { faq, score };
  }
  return best;
}

export function looksLikeOrder(message: string): boolean {
  return /订单号|查订单|订单查询|我的订单|下单/.test(message);
}

export function looksLikeLogistics(message: string): boolean {
  return /物流|快递|运单|到哪|发货了吗|几天到/.test(message);
}

export function extractToolMarker(reply: string): "" | "order" | "logistics" {
  if (/\[\[TOOL:logistics\]\]/i.test(reply)) return "logistics";
  if (/\[\[TOOL:order\]\]/i.test(reply)) return "order";
  return "";
}

export function publicHttpsUrl(raw: string): string {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:") return "";
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host === "0.0.0.0") return "";
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return "";
    return url.toString();
  } catch {
    return "";
  }
}

export function chunkLabel(retrieved: string): string {
  const line = retrieved.split("\n").map((item) => item.trim()).find(Boolean) || "";
  return line.replace(/^#+\s*/, "").slice(0, 40);
}

export function handoffLabel(reason: string): string {
  const labels: Record<string, string> = {
    customer_requested: "顾客要求人工",
    missing_knowledge: "知识库未命中",
    cannot_answer: "无法准确回答",
    policy: "超出回答范围",
    agent_takeover: "客服已接手",
    tool_failed: "查询接口失败",
  };
  return labels[reason] || "";
}

export function buildRulePrompt(guardrails: string, guidelines: string, scenarios: string, tools: string[]): string {
  const parts = [
    "现在你是本店的智能客服。只能依据给定的知识库片段、标准问答和会话记忆回答，不得编造价格、库存、发货时间或订单状态。",
    "当用户用“这个/它/怎么吃/多少钱”等省略问法时，优先从会话记忆和近期对话补全指代。",
    "若知识不足以回答，只输出 [[NO_ANSWER]]。若问题属于禁止事项，只输出 [[POLICY]]。",
  ];
  if (guardrails.trim()) parts.push(`【禁止事项】\n${guardrails.trim()}`);
  if (guidelines.trim()) parts.push(`【回复语气】\n${guidelines.trim()}`);
  if (scenarios.trim()) parts.push(`【场景步骤】\n${scenarios.trim()}`);
  if (tools.length) {
    parts.push(`【可用查询】需要查询时只输出对应标记，不要解释：${tools.map((name) => `[[TOOL:${name}]]`).join("、")}`);
  }
  return parts.join("\n");
}
