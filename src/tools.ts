import { looksLikeLogistics, looksLikeOrder, publicHttpsUrl } from "./assist";
import type { Settings } from "./types";

export type ToolName = "order" | "logistics";

export interface ToolResult {
  ok: boolean;
  reply: string;
  handoff: boolean;
}

const TOOL_TIMEOUT_MS = 8000;

export function enabledTools(settings: Settings): ToolName[] {
  const names: ToolName[] = [];
  if (publicHttpsUrl(settings.order_api_url)) names.push("order");
  if (publicHttpsUrl(settings.logistics_api_url)) names.push("logistics");
  return names;
}

export function toolForMessage(settings: Settings, message: string): ToolName | "" {
  const enabled = new Set(enabledTools(settings));
  if (enabled.has("logistics") && looksLikeLogistics(message)) return "logistics";
  if (enabled.has("order") && looksLikeOrder(message)) return "order";
  return "";
}

export async function callAssistantTool(settings: Settings, name: ToolName, query: string, sessionId: string): Promise<ToolResult> {
  const url = publicHttpsUrl(name === "order" ? settings.order_api_url : settings.logistics_api_url);
  const token = (name === "order" ? settings.order_api_token : settings.logistics_api_token).trim();
  if (!url) return { ok: false, reply: "", handoff: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ tool: name, query, session_id: sessionId }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, reply: "", handoff: false };
    const data = JSON.parse(text) as { reply?: unknown; handoff?: unknown };
    const reply = String(data.reply || "").replace(/\u0000/g, "").trim().slice(0, 2000);
    if (!reply) return { ok: false, reply: "", handoff: false };
    return { ok: true, reply, handoff: Boolean(data.handoff) };
  } catch {
    return { ok: false, reply: "", handoff: false };
  } finally {
    clearTimeout(timer);
  }
}
