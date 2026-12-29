// /api/utterance over real HTTP: a number said before the items, and a sentence
// sent again after the network dropped.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "utterance-"));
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

test.before(async () => {
  await db.init();
  shop = await db.createShop({ shop_name: "Shop A" });
  other = await db.createShop({ shop_name: "Shop B" });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function say(body, as = shop) {
  const res = await fetch(`${base}/api/utterance`, {
    method: "POST",
    headers: { "X-Shop-Code": as.shop_code, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

const PHONE = "9876543210";

test("number first: the bill is ready as soon as the items have prices", async () => {
  const first = await say({ text: `number ${PHONE}` });
  assert.equal(first.detected_phone, PHONE);
  assert.equal(first.ready_to_send, false);
  const second = await say({ text: "2 pen 10 rupaye", known_phone: PHONE });
  assert.equal(second.ready_to_send, true);
});

test("number while a price is missing: ready when the price arrives", async () => {
  const a = await say({ text: "2 pen" });
  const id = a.transaction.transaction_id;
  const b = await say({ text: `number ${PHONE}`, transaction_id: id });
  assert.equal(b.ready_to_send, false);
  const c = await say({ text: "pen 10 rupaye", transaction_id: id, known_phone: PHONE });
  assert.equal(c.filled_price_count, 1);
  assert.equal(c.ready_to_send, true);
});

test("number last still works", async () => {
  const a = await say({ text: "2 pen 10 rupaye" });
  const b = await say({ text: `number ${PHONE}`, transaction_id: a.transaction.transaction_id });
  assert.equal(b.ready_to_send, true);
});

test("chatter with a remembered number does not send the bill", async () => {
  const a = await say({ text: "2 pen 10 rupaye" });
  const b = await say({ text: "haan theek hai", transaction_id: a.transaction.transaction_id, known_phone: PHONE });
  assert.equal(b.ready_to_send, false);
});

test("the same utterance_id never adds the item twice", async () => {
  const body = { text: "2 pen 10 rupaye", utterance_id: "retry-1" };
  const [one, two] = await Promise.all([say(body), say(body)]);
  const three = await say(body);
  assert.equal(one.transaction.transaction_id, two.transaction.transaction_id);
  assert.equal(three.transaction.transaction_id, one.transaction.transaction_id);
  const saved = await db.getTransaction(one.transaction.transaction_id);
  assert.equal(saved.items.length, 1);
});

test("an utterance_id belongs to one shop", async () => {
  const body = { text: "2 pen 10 rupaye", utterance_id: "shared-id" };
  const a = await say(body);
  const b = await say(body, other);
  assert.notEqual(a.transaction.transaction_id, b.transaction.transaction_id);
});

test("a failed attempt is not remembered, so the retry does the work", async () => {
  const body = { text: "2 pen 10 rupaye", utterance_id: "after-failure" };
  const failed = await say({ ...body, transaction_id: "no-such-bill" });
  assert.ok(failed.error);
  const retried = await say(body);
  assert.equal(retried.transaction.items.length, 1);
});
