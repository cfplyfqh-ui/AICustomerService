import type { Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  douyin_app_key: "",
  douyin_app_secret: "",
  douyin_access_token: "",
  wechat_token: "",
  provider: "dashscope",
  api_key: "",
  api_base: "",
  model: "qwen-plus",
  ai_enabled: true,
  intent_rules_text: "",
  human_service_url: "",
  widget_position: "bottom-right",
  widget_offset_x: 20,
  widget_offset_y: 20,
  telegram_enabled: false,
  telegram_bot_token: "",
  telegram_group_id: "",
  telegram_webhook_secret: "",
  telegram_webhook_url: "",
  memory_enabled: true,
  memory_keep_recent_messages: 6,
  memory_summary_max_chars: 200,
  memory_history_window: 10,
  memory_rag_tail_chars: 300,
  last_api_status: "unknown",
  last_api_message: "尚未检测",
  last_api_checked_at: "",
};

const POSITIONS = new Set(["bottom-right", "bottom-left", "top-right", "top-left"]);

export type FormValues = Record<string, string | string[] | File>;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export function normalizeSettings(input: Partial<Settings> | null | undefined): Settings {
  const merged: Settings = { ...DEFAULT_SETTINGS, ...(input || {}) };
  merged.provider = merged.provider === "openai_compatible" ? "openai_compatible" : "dashscope";
  merged.model = String(merged.model || "").trim();
  if (!merged.model) merged.model = merged.provider === "openai_compatible" ? "gpt-4o-mini" : "qwen-plus";
  if (!POSITIONS.has(merged.widget_position)) merged.widget_position = "bottom-right";
  merged.widget_offset_x = clamp(Number(merged.widget_offset_x), 0, 2000, 20);
  merged.widget_offset_y = clamp(Number(merged.widget_offset_y), 0, 2000, 20);
  merged.memory_keep_recent_messages = clamp(Number(merged.memory_keep_recent_messages), 2, 20, 6);
  merged.memory_summary_max_chars = clamp(Number(merged.memory_summary_max_chars), 80, 1000, 200);
  merged.memory_history_window = clamp(Number(merged.memory_history_window), 4, 30, 10);
  merged.memory_rag_tail_chars = clamp(Number(merged.memory_rag_tail_chars), 100, 2000, 300);
  merged.ai_enabled = Boolean(merged.ai_enabled);
  merged.telegram_enabled = Boolean(merged.telegram_enabled);
  merged.memory_enabled = Boolean(merged.memory_enabled);
  const textKeys: (keyof Settings)[] = [
    "douyin_app_key", "douyin_app_secret", "douyin_access_token", "wechat_token",
    "api_key", "api_base", "intent_rules_text", "human_service_url",
    "telegram_bot_token", "telegram_group_id", "telegram_webhook_secret", "telegram_webhook_url",
    "last_api_status", "last_api_message", "last_api_checked_at",
  ];
  for (const key of textKeys) merged[key] = String(merged[key] ?? "") as never;
  return merged;
}

function formValues(form: FormValues, name: string): string[] | null {
  if (!(name in form)) return null;
  const value = form[name];
  if (value instanceof File) return null;
  return (Array.isArray(value) ? value : [value]).map((item) => String(item));
}

function textField(form: FormValues, name: string, current: string): string {
  const values = formValues(form, name);
  if (!values) return current;
  return (values[values.length - 1] || "").trim();
}

function boolField(form: FormValues, name: string, current: boolean): boolean {
  const values = formValues(form, name);
  if (!values) return current;
  return values.some((value) => ["on", "true", "1", "yes"].includes(value.trim().toLowerCase()));
}

function intField(form: FormValues, name: string, current: number, min: number, max: number): number {
  const values = formValues(form, name);
  if (!values) return current;
  const parsed = Number.parseInt((values[values.length - 1] || "").trim(), 10);
  return clamp(parsed, min, max, current);
}

export function collectSettings(form: FormValues, current: Settings): Settings {
  const next: Settings = {
    ...current,
    wechat_token: textField(form, "wechat_token", current.wechat_token),
    provider: textField(form, "provider", current.provider) || "dashscope",
    api_key: textField(form, "api_key", current.api_key),
    api_base: textField(form, "api_base", current.api_base),
    model: textField(form, "model", current.model),
    ai_enabled: boolField(form, "ai_enabled", current.ai_enabled),
    intent_rules_text: textField(form, "intent_rules_text", current.intent_rules_text),
    human_service_url: textField(form, "human_service_url", current.human_service_url),
    widget_position: textField(form, "widget_position", current.widget_position) || "bottom-right",
    widget_offset_x: intField(form, "widget_offset_x", current.widget_offset_x, 0, 2000),
    widget_offset_y: intField(form, "widget_offset_y", current.widget_offset_y, 0, 2000),
    douyin_app_key: textField(form, "douyin_app_key", current.douyin_app_key),
    douyin_app_secret: textField(form, "douyin_app_secret", current.douyin_app_secret),
    douyin_access_token: textField(form, "douyin_access_token", current.douyin_access_token),
    telegram_enabled: boolField(form, "telegram_enabled", current.telegram_enabled),
    telegram_bot_token: textField(form, "telegram_bot_token", current.telegram_bot_token),
    telegram_group_id: textField(form, "telegram_group_id", current.telegram_group_id),
    telegram_webhook_secret: textField(form, "telegram_webhook_secret", current.telegram_webhook_secret),
    telegram_webhook_url: textField(form, "telegram_webhook_url", current.telegram_webhook_url),
    memory_enabled: boolField(form, "memory_enabled", current.memory_enabled),
    memory_keep_recent_messages: intField(form, "memory_keep_recent_messages", current.memory_keep_recent_messages, 2, 20),
    memory_summary_max_chars: intField(form, "memory_summary_max_chars", current.memory_summary_max_chars, 80, 1000),
    memory_history_window: intField(form, "memory_history_window", current.memory_history_window, 4, 30),
    memory_rag_tail_chars: intField(form, "memory_rag_tail_chars", current.memory_rag_tail_chars, 100, 2000),
  };
  for (const key of ["ai_enabled", "telegram_enabled", "memory_enabled"] as const) {
    if (!(key in form)) next[key] = current[key];
  }
  return normalizeSettings(next);
}
