import assert from "node:assert/strict";
import test from "node:test";
import { isSafeSessionId, previewText, safeMediaPath, visitorLabel } from "../src/inbox.ts";

test("访客名称取会话编号末四位", () => {
  assert.equal(visitorLabel("session_8mqe273f2_1797430699937"), "访客 73F2");
  assert.equal(visitorLabel("domain_check_session"), "访客 SION");
  assert.equal(isSafeSessionId("session_8mqe273f2_1797430699937"), true);
  assert.equal(isSafeSessionId("../etc/passwd"), false);
  assert.equal(isSafeSessionId(""), false);
});

test("历史预览保留图片标记并截断长文本", () => {
  assert.equal(previewText("image", ""), "[图片]");
  assert.equal(previewText("text", "  你好\n在吗  "), "你好 在吗");
  const longText = "一二三四五六七八九十".repeat(5);
  assert.equal(previewText("text", longText), `${longText.slice(0, 42)}…`);
  assert.equal(safeMediaPath("/media/2026/06/a.jpg"), "/media/2026/06/a.jpg");
  assert.equal(safeMediaPath("2026/06/a.png"), "/media/2026/06/a.png");
  assert.equal(safeMediaPath("/media/../secret.txt"), "");
  assert.equal(safeMediaPath("https://evil.example/a.jpg"), "");
});
