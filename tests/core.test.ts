import assert from "node:assert/strict";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { parseBiffWorkbook, parseXlsx } from "../src/excel.ts";
import { detectIntent } from "../src/intent.ts";
import { hashPassword as hashTs, verifyPassword } from "../src/password.ts";
import { countChunks, retrieveContextFromText, splitChunks } from "../src/rag.ts";
import { collectSettings, normalizeSettings } from "../src/settings.ts";
import { sha1Hex } from "../src/util.ts";
import { verifyWechatSignature, wechatTextReply, xmlTag } from "../src/wechat.ts";
import { signDouyin } from "../src/douyin.ts";
import { hashPassword as hashMjs } from "../scripts/lib/password.mjs";

test("知识库分块和检索沿用原来的标题规则", () => {
  const kb = "## 常见问题\n### 发货规则\n每日18点前的订单当天发货，顺丰快递。\n\n## 产品信息\n### 红魔\n规格：10粒/盒\n";
  assert.equal(splitChunks(kb).length, 2);
  assert.equal(countChunks(kb), 2);
  const hit = retrieveContextFromText("什么时候发货", kb);
  assert.match(hit, /发货规则/);
  assert.equal(retrieveContextFromText("完全无关的火星天气", kb), "");
});

test("意图识别覆盖问候、售后和自定义规则", () => {
  assert.equal(detectIntent("你好，在吗"), "greeting");
  assert.equal(detectIntent("我要退款"), "refund");
  assert.equal(detectIntent("转人工客服"), "service");
  assert.equal(detectIntent("看看钻石套餐", "vip:钻石,套餐"), "vip");
});

test("保存单个配置项时保留其余配置", () => {
  const current = normalizeSettings({ api_key: "sk-test", wechat_token: "old", ai_enabled: true });
  const next = collectSettings({ wechat_token: "new-token" }, current);
  assert.equal(next.wechat_token, "new-token");
  assert.equal(next.api_key, "sk-test");
  assert.equal(next.ai_enabled, true);
  assert.equal(collectSettings({ ai_enabled: "" }, current).ai_enabled, false);
  assert.equal(collectSettings({ ai_enabled: ["", "on"] }, current).ai_enabled, true);
});

test("后台密码哈希可以互相校验", async () => {
  const fromWorker = await hashTs("admin123");
  const fromAction = await hashMjs("admin123");
  assert.equal(await verifyPassword("admin123", fromWorker), true);
  assert.equal(await verifyPassword("admin123", fromAction), true);
  assert.equal(await verifyPassword("wrong-password", fromAction), false);
});

test("微信验签和 XML 回复", async () => {
  const token = "mytoken";
  const timestamp = "1400000000";
  const nonce = "nonce";
  const signature = await sha1Hex([token, timestamp, nonce].sort().join(""));
  assert.equal(await verifyWechatSignature(token, signature.toUpperCase(), timestamp, nonce), true);
  assert.equal(await verifyWechatSignature(token, "0".repeat(40), timestamp, nonce), false);
  const xml = "<xml><FromUserName><![CDATA[user-1]]></FromUserName><Content>你好</Content></xml>";
  assert.equal(xmlTag(xml, "FromUserName"), "user-1");
  assert.equal(xmlTag(xml, "Content"), "你好");
  assert.match(wechatTextReply("user-1", "gh_account", "收到"), /<!\[CDATA\[收到\]\]>/);
});

test("抖店签名对相同参数稳定", async () => {
  const first = await signDouyin("secret", { app_key: "k", timestamp: "1", access_token: "t" });
  const second = await signDouyin("secret", { timestamp: "1", access_token: "t", app_key: "k" });
  assert.equal(first, second);
  assert.equal(first.length, 64);
});

test("xlsx 解析成知识库文本", () => {
  const data = zipSync({
    "xl/workbook.xml": strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="产品" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/sharedStrings.xml": strToU8("<sst><si><t>你好</t></si><si><t>发货</t></si></sst>"),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>'),
  });
  const text = parseXlsx(data);
  assert.match(text, /## 产品/);
  assert.match(text, /你好 \| 发货/);
});

test("xls 单元格文本和数字", () => {
  const pieces = [
    record(0x0809, u16(0x0600) + u16(0x0010) + u16(0) + u16(0)),
    record(0x00fc, u32(1) + u32(1) + u16(2) + u8(1) + utf16("发货")),
    record(0x00fd, u16(0) + u16(0) + u16(0) + u32(0)),
    record(0x0203, u16(1) + u16(0) + u16(0) + f64(12.5)),
  ];
  const text = parseBiffWorkbook(concat(pieces));
  assert.match(text, /发货/);
  assert.match(text, /12\.5/);
});

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function record(type: number, body: string): Uint8Array {
  const data = Uint8Array.from(body.split("").map((char) => char.charCodeAt(0)));
  const out = new Uint8Array(4 + data.length);
  out[0] = type & 255;
  out[1] = (type >> 8) & 255;
  out[2] = data.length & 255;
  out[3] = (data.length >> 8) & 255;
  out.set(data, 4);
  return out;
}

function u8(value: number): string {
  return String.fromCharCode(value & 255);
}

function u16(value: number): string {
  return String.fromCharCode(value & 255, (value >> 8) & 255);
}

function u32(value: number): string {
  return String.fromCharCode(value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >> 24) & 255);
}

function f64(value: number): string {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, true);
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
}

function utf16(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    out += String.fromCharCode(code & 255, (code >> 8) & 255);
  }
  return out;
}
