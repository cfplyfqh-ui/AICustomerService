export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function safeEqual(a: string, b: string): boolean {
  const aa = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  const len = Math.max(aa.length, bb.length);
  let diff = aa.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (aa[i] || 0) ^ (bb[i] || 0);
  return diff === 0;
}

export async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Hex(key: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function beijingParts(date = new Date()): { dateLine: string; weekday: string; stamp: string } {
  const dateFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(dateFmt.formatToParts(date).map((part) => [part.type, part.value]));
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    weekday: "long",
  }).format(date);
  const hour = parts.hour === "24" ? "00" : parts.hour;
  const stamp = `${parts.year}-${parts.month}-${parts.day} ${hour}:${parts.minute}:${parts.second}`;
  const dateLine = `${parts.year}年${parts.month}月${parts.day}日 ${hour}:${parts.minute}:${parts.second}`;
  return { dateLine, weekday, stamp };
}

export function sessionSecret(envSecret: string | undefined, requestUrl: string): string {
  if (envSecret) return envSecret;
  const host = new URL(requestUrl).hostname;
  if (host === "localhost" || host === "127.0.0.1") return "local-dev-session-secret";
  return "";
}

export function jsonScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
