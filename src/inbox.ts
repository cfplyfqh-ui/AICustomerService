export const ONLINE_SECONDS = 90;

export function isSafeSessionId(sessionId: string): boolean {
  return /^[A-Za-z0-9_.-]{1,80}$/.test(sessionId);
}

export function visitorLabel(sessionId: string): string {
  const matched = sessionId.match(/^session_([A-Za-z0-9]+)_/);
  const token = (matched?.[1] || sessionId.replace(/[^A-Za-z0-9]/g, "")).slice(-4).toUpperCase();
  return `访客 ${token || "访客"}`;
}

export function previewText(msgType: string, content: string): string {
  if (msgType === "image") return "[图片]";
  const text = content.replace(/\s+/g, " ").trim();
  if (!text) return "暂无消息";
  return text.length > 42 ? `${text.slice(0, 42)}…` : text;
}

export function safeMediaPath(mediaUrl: string): string {
  if (!mediaUrl) return "";
  const path = mediaUrl.startsWith("/media/") ? mediaUrl.slice("/media/".length) : mediaUrl.replace(/^\/+/, "");
  if (!path || path.includes("..") || path.includes("\\") || path.includes("://")) return "";
  const ext = path.includes(".") ? path.split(".").pop()?.toLowerCase() || "" : "";
  if (!["jpg", "jpeg", "png", "gif", "webp"].includes(ext)) return "";
  return `/media/${path}`;
}
