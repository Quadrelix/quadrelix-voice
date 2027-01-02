// Correcting a bill line by hand: POST /api/update-item and /api/delete-item (#33).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "edit-item-"));
process.env.DB_FILE = path.join(tmp, "db.json");
process.env.BILLS_DIR = path.join(tmp, "bills");
process.env.UPLOAD_DIR = path.join(tmp, "uploads");
delete process.env.GEMINI_API_KEY; // offline regex parser
delete process.env.ALLOW_LEGACY_SHOP;

const db = require("../src/db/db");
const app = require("../src/app");

let server;
let base;
let shop;
let other;
let sugar;

test.before(async () => {
  await db.init();
  shop = await db.createShop({ shop_name: "Shop A" });
  other = await db.createShop({ shop_name: "Shop B" });
  sugar = await db.upsertProduct(shop.shop_id, { name: "Sugar", selling_price: 45, purchase_price: 40, stock_qty: 20 });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function post(route, body, as = shop) {
  const res = await fetch(`${base}/api/${route}`, {
    method: "POST",
    headers: { "X-Shop-Code": as.shop_code, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// A fresh bill made by speech; returns what the app would send back for a line.
async function bill(text) {
  const { transaction } = (await post("utterance", { text })).body;
  return (index = 0) => ({
    transaction_id: transaction.transaction_id,
    item_index: index,
    seen: transaction.items[index],
  });
}

test("quantity and rate change the line and the bill total", async () => {
  const line = await bill("2 pen 10 rupaye aur 1 copy 30 rupaye");
  const { status, body } = await post("update-item", { ...line(0), quantity: 3, price: 12.5 });
  assert.equal(status, 200);
  assert.equal(body.transaction.items[0].line_total, 37.5);
  assert.equal(body.transaction.items[1].line_total, 30);
  assert.equal(body.transaction.total_amount, 67.5);
});

test("a typed amount is kept exactly and the rate follows from it", async () => {
  const thirds = await bill("3 toffee 5 rupaye");
  const a = (await post("update-item", { ...thirds(), line_total: 10 })).body.transaction;
  assert.deepEqual([a.items[0].price, a.items[0].line_total, a.total_amount], [3.3333, 10, 10]);

  // Heard as ₹12 per gram: the shopkeeper types the amount they meant.
  const lot = await bill("250 gram sugar 12 rupaye");
  const b = (await post("update-item", { ...lot(), line_total: 12 })).body.transaction;
  assert.deepEqual([b.items[0].price, b.total_amount], [0.048, 12]);
});

test("a missing price can be typed", async () => {
  const line = await bill("2 pen");
  const { body } = await post("update-item", { ...line(), price: 10 });
  assert.equal(body.transaction.total_amount, 20);
});

test("a new name moves the line to that product's stock and cost", async () => {
  const line = await bill("2 suger 50 rupaye");
  assert.equal(line().seen.product_id, null);
  const linked = (await post("update-item", { ...line(), name: "  Sugar " })).body.transaction.items[0];
  assert.deepEqual(
    [linked.product_name, linked.product_id, linked.purchase_price, linked.price],
    ["Sugar", sugar.product_id, 40, 50]
  );

  const sold = await bill("1 kilo sugar");
  const renamed = (await post("update-item", { ...sold(), name: "Gud" })).body.transaction.items[0];
  assert.deepEqual([renamed.product_id, renamed.purchase_price, renamed.price], [null, null, 45]);
});

test("a new name fills a missing price from the catalogue, per base unit", async () => {
  const line = await bill("250 gram suger");
  const item = (await post("update-item", { ...line(), name: "Sugar" })).body.transaction.items[0];
  assert.deepEqual([item.quantity, item.unit, item.line_total], [0.25, "kilo", 11.25]);
});

test("name and amount together keep the typed amount", async () => {
  const line = await bill("250 gram suger");
  const item = (await post("update-item", { ...line(), name: "Sugar", line_total: 12 })).body.transaction.items[0];
  assert.deepEqual([item.product_id, item.quantity, item.unit, item.line_total], [sugar.product_id, 250, "gram", 12]);
});

test("selling more than the stock warns", async () => {
  const line = await bill("1 kilo sugar");
  assert.match((await post("update-item", { ...line(), quantity: 25 })).body.message, /20/);
});

test("delete removes only that line", async () => {
  const line = await bill("2 pen 10 rupaye aur 1 copy 30 rupaye");
  const { body } = await post("delete-item", line(0));
  assert.deepEqual(body.transaction.items.map((i) => i.product_name), ["Copy"]);
  assert.equal(body.transaction.total_amount, 30);
});

test("unusable values are a 400 and leave the bill alone", async () => {
  const line = await bill("2 pen 10 rupaye");
  for (const bad of [{ quantity: 0 }, { quantity: 0.0001 }, { quantity: "2 kg" }, { quantity: null }, { price: -1 }, { line_total: "x" }, { name: "  " }, { name: "a".repeat(81) }]) {
    assert.equal((await post("update-item", { ...line(), ...bad })).status, 400, JSON.stringify(bad));
  }
  const after = await db.getTransaction(line().transaction_id);
  assert.equal(after.total_amount, 20);
});

test("a line that changed meanwhile is a 409, never an edit of another line", async () => {
  const line = await bill("2 pen 10 rupaye aur 1 copy 30 rupaye");
  await post("delete-item", line(0)); // Copy is line 0 now
  for (const route of ["update-item", "delete-item"]) {
    const { status, body } = await post(route, { ...line(0), quantity: 9 });
    assert.deepEqual([status, body.code], [409, "items_changed"]);
  }
  assert.equal((await db.getTransaction(line().transaction_id)).total_amount, 30);
});

test("another shop's bill is a 404, a finished bill a 409", async () => {
  const line = await bill("2 pen 10 rupaye");
  assert.equal((await post("update-item", { ...line(), quantity: 1 }, other)).status, 404);
  await post("finalize", { transaction_id: line().transaction_id, phone: "9876543210" });
  const { status, body } = await post("update-item", { ...line(), quantity: 1 });
  assert.deepEqual([status, body.code], [409, "bill_frozen"]);
});
