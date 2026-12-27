// Explicit opt-in only. Never reads DATABASE_URL or .env for test credentials.
// Each run creates and drops its own schema in the supplied test database.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("PostgreSQL replaceItems: swaps the list, refuses a stale edit, refuses a frozen bill", {
  skip: !process.env.TEST_DATABASE_URL && "Set TEST_DATABASE_URL to a disposable PostgreSQL database",
}, async (t) => {
  const { Client } = require("pg");
  const schema = `replace_test_${randomUUID().replaceAll("-", "")}`;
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
  const shop = await db.createShop({ shop_name: "Replace regression test" });

  const first = [
    { product_name: "Saree", quantity: 2, price: 100, line_total: 200 },
    { product_name: "Pant", quantity: 3, price: null, line_total: null },
  ];
  const txn = await db.createTransaction({ shop_id: shop.shop_id, items: first });

  // A correction and a removal land together, and the total follows.
  const edited = [{ product_name: "Saree", quantity: 3, price: 100, line_total: 300 }];
  const out = await db.replaceItems(txn.transaction_id, edited, first);
  assert.deepEqual(out.items, edited);
  assert.equal(Number(out.total_amount), 300);
  assert.deepEqual((await db.getTransaction(txn.transaction_id)).items, edited);

  // Someone else changed the bill after this edit was worked out: refuse, so the
  // caller can redo it against the fresh bill instead of undoing the other edit.
  await assert.rejects(
    db.replaceItems(txn.transaction_id, [{ product_name: "X", quantity: 1, price: 1, line_total: 1 }], first),
    (err) => err.code === "items_changed"
  );
  assert.deepEqual((await db.getTransaction(txn.transaction_id)).items, edited);

  await assert.rejects(db.replaceItems(randomUUID(), edited, edited), /not found/i);

  const done = await db.createTransaction({ shop_id: shop.shop_id, items: edited });
  await db.finalizeSale(done.transaction_id, { phone: "9876543210", bill_image_path: "x.png" });
  await assert.rejects(
    db.replaceItems(done.transaction_id, [], edited),
    (err) => err.code === "bill_frozen"
  );
});
