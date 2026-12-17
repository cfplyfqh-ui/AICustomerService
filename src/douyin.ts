import { hmacSha256Hex, safeEqual } from "./util";
import type { Settings } from "./types";

const DOUYIN_SEND_URL = "https://openapi.jinritemai.com/api/shop/im/sendMessage";

export async function signDouyin(appSecret: string, params: Record<string, string>): Promise<string> {
  const paramStr = Object.keys(params).sort().map((key) => `${key}${params[key]}`).join("");
  return hmacSha256Hex(appSecret, appSecret + paramStr + appSecret);
}

export async function verifyDouyinRequest(appSecret: string, signHeader: string, body: string): Promise<boolean> {
  if (!appSecret) return true;
  if (!signHeader) return false;
  const expected = await hmacSha256Hex(appSecret, body);
  return safeEqual(expected, signHeader.toLowerCase());
}

export async function sendDouyinMessage(
  settings: Pick<Settings, "douyin_access_token" | "douyin_app_key" | "douyin_app_secret">,
  shopId: string,
  toUser: string,
  content: string,
): Promise<boolean> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = {
    app_key: settings.douyin_app_key,
    timestamp,
    access_token: settings.douyin_access_token,
  };
  const sign = await signDouyin(settings.douyin_app_secret, params);
  try {
    const response = await fetch(DOUYIN_SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-app-key": settings.douyin_app_key,
        "x-access-token": settings.douyin_access_token,
      },
      body: JSON.stringify({
        msg_id: String(Date.now()),
        shop_id: shopId,
        to_user_id: toUser,
        msg_type: 1,
        content: JSON.stringify({ text: content }),
        timestamp,
        sign,
      }),
    });
    const result = await response.json() as { errno?: number };
    if (result.errno === 0) {
      console.log("[douyin] 消息发送成功:", toUser);
      return true;
    }
    console.log("[douyin] 消息发送失败:", JSON.stringify(result));
    return false;
  } catch (error) {
    console.log("[douyin] 发送异常:", String(error));
    return false;
  }
}

export function douyinText(content: unknown): string {
  if (!content) return "";
  if (typeof content === "string") {
    try {
      const parsed = JSON.parse(content) as { text?: string };
      return String(parsed.text || content).trim();
    } catch {
      return content.trim();
    }
  }
  if (typeof content === "object" && content && "text" in content) {
    return String((content as { text?: string }).text || "").trim();
  }
  return "";
}
