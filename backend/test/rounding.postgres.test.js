// The SQL that writes amounts rounds them to paise too (#34).
//
// Explicit opt-in only, like the other *.postgres tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("PostgreSQL: line totals and bill totals are rounded", {
  skip: !process.env.TEST_DATABASE_URL && "Set TEST_DATABASE_URL to a disposable PostgreSQL database",
}, async (t) => {
  const { Client } = require("pg");
  const schema = `rounding_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  let db;
  t.after(async () => {
    try { if (db) await db.close(); }
    finally {
      try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
      finally { await admin.end(); }
    }
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = url.toString();
  delete process.env.DB_FILE;
  db = require("../src/db/db");
  await db.init();

  const shop = await db.createShop({ shop_name: "Rounding regression" });
  const sale = await db.createTransaction({
    shop_id: shop.shop_id,
    items: [{ product_name: "Sugar", quantity: 0.7, price: null, line_total: null }],
  });
  const priced = await db.updateItemPrice(sale.transaction_id, 0, 45);
  assert.equal(priced.items[0].line_total, 31.5);
  assert.equal(priced.total_amount, 31.5);

  const toffee = { product_name: "Toffee", quantity: 1, price: 0.1, line_total: 0.1 };
  const more = await db.addItemsToTransaction(sale.transaction_id, [toffee, toffee]);
  assert.equal(more.total_amount, 31.7);
});
