import { safeEqual, sha1Hex } from "./util";

export function xmlTag(xml: string, tag: string): string {
  const cdata = xml.match(new RegExp(`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`, "i"));
  if (cdata) return cdata[1];
  const plain = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  return plain ? plain[1].trim() : "";
}

export async function verifyWechatSignature(token: string, signature: string, timestamp: string, nonce: string): Promise<boolean> {
  if (!token || !signature) return false;
  const hash = await sha1Hex([token, timestamp, nonce].sort().join(""));
  return safeEqual(hash, signature.trim().toLowerCase());
}

export function wechatTextReply(toUser: string, fromUser: string, content: string): string {
  const safe = content.replace(/\]\]>/g, "]] >");
  return `<xml><ToUserName><![CDATA[${toUser}]]></ToUserName><FromUserName><![CDATA[${fromUser}]]></FromUserName><CreateTime>${Math.floor(Date.now() / 1000)}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${safe}]]></Content></xml>`;
}
