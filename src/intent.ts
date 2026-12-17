const DEFAULT_INTENT_KEYWORDS: Record<string, string[]> = {
  refund: ["退货", "退款", "换货", "售后"],
  shipping: ["物流", "发货", "快递", "几天到", "到货"],
  invoice: ["发票", "税号", "抬头"],
  service: ["人工", "客服", "投诉", "电话"],
  product: ["产品", "参数", "配置", "价格", "介绍", "型号"],
  greeting: ["你好", "在吗", "谢谢", "hi", "hello"],
};

export function parseCustomIntentRules(rulesText: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const rawLine of (rulesText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes(":")) continue;
    const splitAt = line.indexOf(":");
    const intent = line.slice(0, splitAt).trim();
    const keywords = line.slice(splitAt + 1).split(",").map((item) => item.trim()).filter(Boolean);
    if (intent && keywords.length) result[intent] = keywords;
  }
  return result;
}

export function getIntentKeywords(rulesText = ""): Record<string, string[]> {
  const custom = parseCustomIntentRules(rulesText);
  if (!Object.keys(custom).length) return DEFAULT_INTENT_KEYWORDS;
  const merged: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(DEFAULT_INTENT_KEYWORDS)) merged[key] = value.slice();
  Object.assign(merged, custom);
  return merged;
}

export function detectIntent(question: string, rulesText = ""): string {
  const q = (question || "").toLowerCase();
  let bestIntent = "unknown";
  let bestScore = 0;
  for (const [intent, keywords] of Object.entries(getIntentKeywords(rulesText))) {
    const score = keywords.reduce((sum, keyword) => sum + (q.includes(keyword.toLowerCase()) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestIntent = intent;
    }
  }
  return bestIntent === "unknown" ? "unknown" : bestIntent;
}
