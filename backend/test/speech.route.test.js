// End-to-end over real HTTP, with only the language model scripted. What a
// sentence DOES to a bill is decided by the model; this checks the routes honour
// that decision: add, correct, remove, ignore chatter, and what happens when the
// model is unreachable.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "speech-"));
process.env.DB_FILE = path.join(tmp, "db.json");
process.env.BILLS_DIR = path.join(tmp, "bills");
process.env.UPLOAD_DIR = path.join(tmp, "uploads");
delete process.env.GEMINI_API_KEY;
delete process.env.WHATSAPP_PROVIDER;
delete process.env.ALLOW_LEGACY_SHOP;

// The routes destructure interpretUtterance when they are loaded, so the stub
// has to be in place before ../src/app is required.
const parser = require("../src/services/parser");
let script = new Map();
let modelDown = false;
test.mock.method(parser, "interpretUtterance", async (text) => {
  if (modelDown) return null;
  if (!script.has(text)) throw new Error(`unscripted sentence: ${text}`);
  return script.get(text);
});

const db = require("../src/db/db");
const app = require("../src/app");

let server;
let base;
let shop;

test.before(async () => {
  await db.init();
  shop = await db.createShop({ shop_name: "Speech Shop", upi_id: "s@upi", owner_phone: "9000000003" });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function post(route, body) {
  const res = await fetch(base + route, {
    method: "POST",
    headers: { "X-Shop-Code": shop.shop_code, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

const sale = (actions) => ({ isSaleTalk: true, actions });
const chatter = { isSaleTalk: false, actions: [] };

test("a sentence adds, a repeat corrects, chatter changes nothing, 'hata do' removes", async () => {
  modelDown = false;
  script = new Map([
    ["2 saree aur 3 pant 100 rupaye", sale([
      { op: "add", product: "Saree", quantity: 2, unit: null, price: null },
      { op: "add", product: "Pant", quantity: 3, unit: null, price: 100 },
    ])],
    ["3 saree 100 rupaye", sale([{ op: "update", index: 0, quantity: 3, price: 100 }])],
    ["haan bhaiya ek 2 minute ruko", chatter],
    ["pant hata do", sale([{ op: "remove", index: 1 }])],
  ]);

  let r = await post("/api/utterance", { text: "2 saree aur 3 pant 100 rupaye" });
  assert.equal(r.status, 200);
  const id = r.body.transaction.transaction_id;
  assert.equal(r.body.transaction.items.length, 2);
  assert.equal(r.body.missing_price_count, 1); // saree has no price yet

  r = await post("/api/utterance", { text: "3 saree 100 rupaye", transaction_id: id });
  assert.equal(r.body.transaction.items.length, 2, "repeat must not add a third line");
  assert.equal(r.body.transaction.items[0].quantity, 3);
  assert.equal(r.body.transaction.items[0].line_total, 300);
  assert.equal(r.body.filled_price_count, 1);
  assert.equal(r.body.missing_price_count, 0);
  assert.equal(r.body.transaction.total_amount, 600);

  r = await post("/api/utterance", { text: "haan bhaiya ek 2 minute ruko", transaction_id: id });
  assert.equal(r.body.transaction.items.length, 2, "chatter must not become a product");
  assert.deepEqual(r.body.changes, []);

  // No digit in it: only the edit-word gate lets this reach the model.
  r = await post("/api/utterance", { text: "pant hata do", transaction_id: id });
  assert.deepEqual(r.body.transaction.items.map((i) => i.product_name), ["Saree"]);
  assert.equal(r.body.transaction.total_amount, 300);
});

test("/parse-item tells the shopkeeper when nothing in the sentence was a sale", async () => {
  modelDown = false;
  script = new Map([["kitna hua 2 minute", chatter]]);
  const r = await post("/api/parse-item", { text: "kitna hua 2 minute" });
  assert.equal(r.status, 422);
  assert.match(r.body.error, /bill ki koi cheez nahi mili/);
});

test("a bill that is already finalized cannot be edited by speech", async () => {
  modelDown = false;
  script = new Map([
    ["1 kurta 500 rupaye", sale([{ op: "add", product: "Kurta", quantity: 1, unit: null, price: 500 }])],
    ["2 kurta", sale([{ op: "update", index: 0, quantity: 2, price: null }])],
  ]);
  let r = await post("/api/utterance", { text: "1 kurta 500 rupaye" });
  const id = r.body.transaction.transaction_id;
  r = await post("/api/finalize", { transaction_id: id, phone: "9876543210" });
  assert.equal(r.status, 200);

  r = await post("/api/utterance", { text: "2 kurta", transaction_id: id });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "bill_frozen");
});

test("model unreachable: the offline parser still bills a plain sentence", async () => {
  modelDown = true;
  const r = await post("/api/utterance", { text: "5 shirt 500 rupaye" });
  assert.equal(r.status, 200);
  assert.equal(r.body.transaction.items.length, 1);
  assert.equal(r.body.transaction.items[0].quantity, 5);
  assert.equal(r.body.transaction.items[0].price, 500);
});

test("model unreachable: chatter is not turned into a long made-up product", async () => {
  modelDown = true;
  const r = await post("/api/utterance", {
    text: "haan bhaiya ek minute ruko main dekhta hoon kaun sa rang chahiye aapko theek hai",
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.transaction, null, "no bill should be created from chatter");
});
