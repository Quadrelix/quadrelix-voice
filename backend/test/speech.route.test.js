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
const seenContext = [];
test.mock.method(parser, "interpretUtterance", async (text, _items, context) => {
  if (modelDown) return null;
  if (!script.has(text)) throw new Error(`unscripted sentence: ${text}`);
  seenContext.push({ text, context });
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

const sale = (actions, reply = "") => ({ isSaleTalk: true, actions, reply, clarify: false });
const chatter = { isSaleTalk: false, actions: [], reply: "", clarify: false };
const ask = (reply) => ({ isSaleTalk: true, actions: [], reply, clarify: true });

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

test("the app answers in one sentence, and a question changes nothing until answered", async () => {
  modelDown = false;
  seenContext.length = 0;
  script = new Map([
    ["1 saree 100 rupaye", sale([{ op: "add", product: "Saree", quantity: 1, unit: null, price: 100 }], "Saree 1, 100 rupaye.")],
    ["rate badal do 2 hazaar", ask("Kis item ka rate 2000 karun?")],
    ["saree ka", sale([{ op: "update", index: 0, quantity: null, price: 2000 }], "Saree ka rate 2000 kar diya.")],
  ]);

  let r = await post("/api/utterance", { text: "1 saree 100 rupaye" });
  const id = r.body.transaction.transaction_id;
  // The confirmation is built from what happened, not from the model's own words
  // ("Saree 1, 100 rupaye." in the script is ignored).
  assert.equal(r.body.message, "Saree 1 x ₹100 jod diya");
  assert.equal(r.body.needs_clarification, false);

  r = await post("/api/utterance", { text: "rate badal do 2 hazaar", transaction_id: id });
  assert.equal(r.body.needs_clarification, true);
  assert.equal(r.body.message, "Kis item ka rate 2000 karun?");
  assert.equal(r.body.transaction.items[0].price, 100, "nothing changes until the question is answered");

  r = await post("/api/utterance", { text: "saree ka", transaction_id: id });
  assert.equal(r.body.transaction.items[0].price, 2000);
  assert.equal(r.body.message, "Saree: 1 x ₹2000");

  // The answer is read with the question in front of it.
  const answer = seenContext.find((c) => c.text === "saree ka");
  assert.ok(answer.context.recent.some((l) => l.includes("app asked: Kis item ka rate 2000 karun?")));
  assert.ok(answer.context.recent.includes("1 saree 100 rupaye"));
});

test("the model is told this shop's product names", async () => {
  modelDown = false;
  seenContext.length = 0;
  await db.upsertProduct(shop.shop_id, { name: "Banarasi Saree", selling_price: 900, stock_qty: 5 });
  script = new Map([["2 banarasi", chatter]]);
  await post("/api/utterance", { text: "2 banarasi" });
  const seen = seenContext.find((c) => c.text === "2 banarasi");
  assert.ok(seen.context.catalog.includes("Banarasi Saree"));
});

test("'sari' is the catalog's 'Cotton Kurta': stock goes down when the bill is sent, and overselling is flagged", async () => {
  modelDown = false;
  const product = await db.upsertProduct(shop.shop_id, {
    name: "Cotton Kurta", selling_price: 300, purchase_price: 200, stock_qty: 5,
  });
  script = new Map([
    ["do kurte", sale([{ op: "add", product: "kurte", catalogName: "Cotton Kurta", quantity: 2, unit: null, price: null }])],
    ["nau kurte", sale([{ op: "update", index: 0, quantity: 9, price: null }])],
    ["teen kurte", sale([{ op: "update", index: 0, quantity: 3, price: null }])],
  ]);

  let r = await post("/api/utterance", { text: "do kurte" });
  const id = r.body.transaction.transaction_id;
  const line = r.body.transaction.items[0];
  assert.equal(line.product_name, "Cotton Kurta", "the bill carries the catalog spelling");
  assert.equal(line.product_id, product.product_id);
  assert.equal(line.price, 300, "price comes from the catalog");

  r = await post("/api/utterance", { text: "nau kurte", transaction_id: id });
  assert.match(r.body.message, /stock mein sirf 5 hain/);
  assert.equal(r.body.transaction.items[0].quantity, 9, "overselling is flagged, not blocked");

  r = await post("/api/utterance", { text: "teen kurte", transaction_id: id });
  assert.doesNotMatch(r.body.message, /stock mein sirf/);

  const before = (await db.listProducts(shop.shop_id)).find((p) => p.product_id === product.product_id);
  assert.equal(before.stock_qty, 5, "nothing leaves stock until the bill is sent");
  r = await post("/api/finalize", { transaction_id: id, phone: "9876543210" });
  assert.equal(r.status, 200);
  const after = (await db.listProducts(shop.shop_id)).find((p) => p.product_id === product.product_id);
  assert.equal(after.stock_qty, 2, "5 in stock - 3 sold");
});

test("a catalog name the model invents does not tie a line to any stock", async () => {
  modelDown = false;
  script = new Map([
    ["ek lehenga", sale([{ op: "add", product: "lehenga", catalogName: "Silk Lehenga", quantity: 1, unit: null, price: 900 }])],
  ]);
  const r = await post("/api/utterance", { text: "ek lehenga" });
  const line = r.body.transaction.items[0];
  assert.equal(line.product_name, "lehenga");
  assert.equal(line.product_id, null);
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
