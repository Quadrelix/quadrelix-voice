// A catalogue price is per kilo / per piece. "250 gram" and "1 dozen" have to be
// converted before they are priced or taken off stock.
const test = require("node:test");
const assert = require("node:assert/strict");

const { parseWithRegex } = require("../src/services/parser");
const { autoFillPrices, linkToCatalog } = require("../src/services/productMatch");
const { applyActions } = require("../src/services/billEdit");
const { stockQuantity } = require("../src/services/units");
const { dailyReport } = require("../src/services/report");

const catalog = [
  { product_id: "p1", name: "Sugar", selling_price: 45, purchase_price: 40 },
  { product_id: "p2", name: "Kela", selling_price: 5, purchase_price: 3 },
];
const total = (i) => Math.round(i.quantity * i.price * 100) / 100;
const toStored = (p) => ({
  product_name: p.product, quantity: p.quantity, unit: p.unit, price: p.price,
  product_id: p.product_id ?? null, line_total: p.price != null ? p.quantity * p.price : null,
});

test("offline parser: gram and dozen are priced per kilo and per piece", () => {
  const [sugar] = parseWithRegex("250 gram sugar");
  const [kela] = parseWithRegex("1 dozen kela");
  autoFillPrices([sugar, kela], catalog);
  assert.deepEqual([sugar.quantity, sugar.unit, total(sugar)], [0.25, "kilo", 11.25]);
  assert.deepEqual([kela.quantity, kela.unit, total(kela)], [12, "piece", 60]);
});

test("AI actions: the same conversion applies to a linked line", () => {
  const actions = [
    { op: "add", product: "cheeni", catalogName: "Sugar", quantity: 250, unit: "gram", price: null },
    { op: "add", product: "केला", catalogName: "Kela", quantity: 1, unit: "दर्जन", price: null },
  ];
  linkToCatalog(actions, catalog);
  assert.deepEqual(actions.map((a) => [a.quantity, a.unit, total(a)]), [[0.25, "kilo", 11.25], [12, "पीस", 60]]);
});

test("a price the shopkeeper said is left in the spoken unit", () => {
  const [item] = parseWithRegex("2 dozen kela 50 rupaye");
  autoFillPrices([item], catalog);
  assert.deepEqual([item.quantity, item.unit, item.price], [2, "dozen", 50]);
  assert.equal(stockQuantity(item), 24, "stock still moves in pieces");
});

test("a unit not in the table is untouched", () => {
  const item = { product: "Sugar", quantity: 2, unit: "kilo", price: null };
  autoFillPrices([item], catalog);
  assert.deepEqual([item.quantity, item.unit, item.price], [2, "kilo", 45]);
});

test("changing the quantity in grams keeps the per-kilo price", () => {
  for (const unit of ["kilo", null]) {
    const bill = [{ product_name: "Sugar", quantity: 1, unit, price: 45, line_total: 45 }];
    const { items } = applyActions(bill, [{ op: "update", index: 0, quantity: 500, unit: "gram" }], toStored);
    assert.deepEqual([items[0].quantity, items[0].unit, items[0].line_total], [0.5, "kilo", 22.5]);
  }
});

test("a line priced per gram stays per gram when the quantity changes", () => {
  const bill = [{ product_name: "Kesar", quantity: 2, unit: "gram", price: 300, line_total: 600 }];
  const { items } = applyActions(bill, [{ op: "update", index: 0, quantity: 3, unit: "ग्राम" }], toStored);
  assert.deepEqual([items[0].quantity, items[0].line_total], [3, 900]);
});

test("report cost uses the base unit, not the spoken number", () => {
  const report = dailyReport({
    date: "2026-01-01",
    products: [],
    transactions: [{
      status: "confirmed", finalized_at: "2026-01-01T06:00:00Z",
      items: [{ product_name: "Sugar", quantity: 250, unit: "gram", price: 0.048, line_total: 12, purchase_price: 40 }],
    }],
  });
  assert.equal(report.total_cost, 10);
});
