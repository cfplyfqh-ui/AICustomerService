import assert from "node:assert/strict";
import test from "node:test";
import { historyBeforeId, historyPage, historyQuery } from "../src/history.ts";

test("历史会话页码和搜索词有边界", () => {
  assert.equal(historyPage(""), 1);
  assert.equal(historyPage("0"), 1);
  assert.equal(historyPage("3"), 3);
  assert.equal(historyPage("9999"), 500);
  assert.equal(historyQuery("  订单   号  "), "订单 号");
  assert.equal(historyQuery("a".repeat(80)).length, 40);
  assert.equal(historyBeforeId(""), 0);
  assert.equal(historyBeforeId("-4"), 0);
  assert.equal(historyBeforeId("18"), 18);
});
