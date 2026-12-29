// Money is rounded to paise everywhere (#34), and extra spoken words do not
// link to a shorter catalogue name (#35).
const test = require("node:test");
const assert = require("node:assert/strict");

const { roundMoney, formatMoney } = require("../src/services/money");
const { findCatalogMatch } = require("../src/services/productMatch");
const { applyActions } = require("../src/services/billEdit");
const { dailyReport } = require("../src/services/report");

test("0.7 x 45 is 31.50", () => {
  assert.equal(roundMoney(0.7 * 45), 31.5);
  assert.equal(formatMoney(0.7 * 45), "31.50");
  assert.equal(formatMoney(1250), "1250");
  assert.equal(roundMoney(1.005), 1.01);
});

test("a rate finer than a paisa is not rounded away", () => {
  assert.equal(formatMoney(0.048), "0.048");
});

test("an edited line and the report carry rounded amounts", () => {
  const bill = [{ product_name: "Sugar", quantity: 1, unit: "kilo", price: 45, line_total: 45 }];
  const { items } = applyActions(bill, [{ op: "update", index: 0, quantity: 0.7 }], (x) => x);
  assert.equal(items[0].line_total, 31.5);

  const line = { product_name: "Toffee", quantity: 1, line_total: 0.1, purchase_price: null };
  const report = dailyReport({
    date: "2026-01-01",
    products: [],
    transactions: [{
      status: "confirmed", payment_status: "credit", total_amount: 0.3,
      finalized_at: "2026-01-01T06:00:00Z", items: [line, line, line],
    }],
  });
  assert.equal(report.total_sales, 0.3);
  assert.equal(report.best_sellers[0].revenue, 0.3);
  assert.equal(report.outstanding_credit, 0.3);
});

test("aam papad does not take the price of aam", () => {
  const catalog = [{ product_id: "p1", name: "Aam", selling_price: 60 }];
  assert.equal(findCatalogMatch(catalog, { product: "aam papad" }), null);
  assert.equal(findCatalogMatch(catalog, { product: "aam" }).product_id, "p1");
});

test("namak still finds Tata Namak", () => {
  const catalog = [{ product_id: "p1", name: "Tata Namak", brand: "Tata" }];
  assert.equal(findCatalogMatch(catalog, { product: "namak" }).product_id, "p1");
});
