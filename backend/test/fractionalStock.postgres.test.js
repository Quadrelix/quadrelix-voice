// Real-PostgreSQL regression test for selling a part of a unit (0.5 kilo, 250
// gram). The lowdb adapter accepts any number, so only real SQL can show this.
//
// Explicit opt-in only, like the other *.postgres tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("PostgreSQL: fractional quantities can be sold and come off stock", {
  skip: !process.env.TEST_DATABASE_URL && "Set TEST_DATABASE_URL to a disposable PostgreSQL database",
}, async (t) => {
  const { Client } = require("pg");
  const schema = `fraction_test_${randomUUID().replaceAll("-", "")}`;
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

  const shop = await db.createShop({ shop_name: "Fraction regression" });
  // A database created before this fix has INTEGER stock; the next boot must
  // widen it without touching the counts.
  await admin.query(`ALTER TABLE ${schema}.products ALTER COLUMN stock_qty TYPE INTEGER`);
  const old = await db.upsertProduct(shop.shop_id, { name: "Soap", stock_qty: 7 });
  await db.init();
  await db.init();
  const stock = async (id) =>
    (await db.listProducts(shop.shop_id)).find((p) => p.product_id === id).stock_qty;
  assert.equal(await stock(old.product_id), 7, "whole-number stock is unchanged");

  const sugar = await db.upsertProduct(shop.shop_id, { name: "Sugar", selling_price: 45, stock_qty: 20 });
  const sell = async (quantity, unit) => {
    const sale = await db.createTransaction({
      shop_id: shop.shop_id,
      items: [{ product_name: "Sugar", quantity, unit, price: 45, line_total: quantity * 45, product_id: sugar.product_id }],
    });
    await db.finalizeSale(sale.transaction_id, { phone: "9876543210", bill_image_path: "bill.png" });
  };

  await sell(0.5, "kilo");
  assert.equal(await stock(sugar.product_id), 19.5);
  // A line priced by the shopkeeper keeps the spoken unit; stock still moves in kilos.
  await sell(250, "gram");
  assert.equal(await stock(sugar.product_id), 19.25);
});
