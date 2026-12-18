import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRulePrompt,
  composeHandoff,
  extractToolMarker,
  handoffLabel,
  matchFaq,
  publicHttpsUrl,
} from "../src/assist.ts";
import { normalizeSettings } from "../src/settings.ts";
import { enabledTools, toolForMessage } from "../src/tools.ts";

test("标准问答按较长关键词命中，过短关键词不生效", () => {
  const faqs = [
    { id: 1, question: "什么时候发货", answer: "18点前当天发", keywords: "发货时间,什么时候发货", enabled: 1 },
    { id: 2, question: "短词", answer: "不应该命中", keywords: "发", enabled: 1 },
    { id: 3, question: "停用的发货说明", answer: "停用答案", keywords: "什么时候发货", enabled: 0 },
  ];
  assert.equal(matchFaq("请问什么时候发货", faqs)?.faq.answer, "18点前当天发");
  assert.equal(matchFaq("我想退款", faqs), null);
  assert.equal(matchFaq("发", faqs), null);
});

test("交接语附带人工链接，查询工具只接受公网 https", () => {
  assert.equal(composeHandoff("请稍候", "https://example.com/kf"), "请稍候\nhttps://example.com/kf");
  assert.match(composeHandoff("  ", ""), /转接人工/);
  assert.equal(publicHttpsUrl("http://shop.example.com/order"), "");
  assert.equal(publicHttpsUrl("https://127.0.0.1/order"), "");
  assert.equal(publicHttpsUrl("https://shop.example.com/order"), "https://shop.example.com/order");
  const ready = normalizeSettings({
    order_api_url: "https://shop.example.com/order",
    logistics_api_url: "https://10.0.0.8/ship",
  });
  assert.deepEqual(enabledTools(ready), ["order"]);
  assert.equal(toolForMessage(ready, "帮我查一下我的订单"), "order");
  assert.equal(toolForMessage(ready, "快递到哪了"), "");
  assert.equal(extractToolMarker("请稍等 [[TOOL:logistics]]"), "logistics");
  assert.equal(handoffLabel("missing_knowledge"), "知识库未命中");
  assert.match(buildRulePrompt("不编造价格", "", "先要订单号", ["order"]), /不编造价格/);
  assert.match(buildRulePrompt("不编造价格", "", "先要订单号", ["order"]), /\[\[TOOL:order\]\]/);
});
