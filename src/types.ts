export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET?: string;
}

export interface Settings {
  douyin_app_key: string;
  douyin_app_secret: string;
  douyin_access_token: string;
  wechat_token: string;
  provider: string;
  api_key: string;
  api_base: string;
  model: string;
  ai_enabled: boolean;
  intent_rules_text: string;
  human_service_url: string;
  widget_position: string;
  widget_offset_x: number;
  widget_offset_y: number;
  telegram_enabled: boolean;
  telegram_bot_token: string;
  telegram_group_id: string;
  telegram_webhook_secret: string;
  telegram_webhook_url: string;
  memory_enabled: boolean;
  memory_keep_recent_messages: number;
  memory_summary_max_chars: number;
  memory_history_window: number;
  memory_rag_tail_chars: number;
  guardrails_text: string;
  guidelines_text: string;
  scenarios_text: string;
  handoff_message: string;
  order_api_url: string;
  order_api_token: string;
  logistics_api_url: string;
  logistics_api_token: string;
  last_api_status: string;
  last_api_message: string;
  last_api_checked_at: string;
}

export interface ChatMessage {
  id: number;
  session_id: string;
  role: string;
  content: string;
  source: string;
  msg_type: string;
  media_url: string;
  created_at: string;
}

export interface AiResult {
  reply: string;
  answered: boolean;
  reason: string;
  handoff: boolean;
  source: string;
  detail: string;
}
