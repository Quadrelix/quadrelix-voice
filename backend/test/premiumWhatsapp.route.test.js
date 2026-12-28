// Automatic WhatsApp is a premium switch. A free shop's bill must never reach the
// paid sender (it costs money per bill); a premium shop's bill must. Real HTTP,
// real routes; only the sender is stubbed so nothing is ever sent.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "premium-"));
process.env.DB_FILE = path.join(tmp, "db.json");
process.env.BILLS_DIR = path.join(tmp, "bills");
process.env.UPLOAD_DIR = path.join(tmp, "uploads");
process.env.ADMIN_TOKEN = "test-admin-token";
delete process.env.GEMINI_API_KEY;
delete process.env.WHATSAPP_PROVIDER;
delete process.env.ALLOW_LEGACY_SHOP;

// sale.js destructures the sender when it loads, so stub it before requiring the app.
const whatsapp = require("../src/services/whatsapp");
const sent = [];
test.mock.method(whatsapp, "sendBillOnWhatsApp", async (args) => {
  sent.push(args);
  return { status: "sent", provider: "meta", id: "wamid.TEST" };
});

const db = require("../src/db/db");
const app = require("../src/app");

let server;
let base;
let shop;

test.before(async () => {
  await db.init();
  shop = await db.createShop({ shop_name: "Plan Shop", upi_id: "p@upi", owner_phone: "9000000009" });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, route, { code, admin, body } = {}) {
  const res = await fetch(base + route, {
    method,
    headers: {
      ...(code ? { "X-Shop-Code": code } : {}),
      ...(admin ? { Authorization: `Bearer ${admin}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

async function sale() {
  const r = await call("POST", "/api/utterance", { code: shop.shop_code, body: { text: "2 aam 60 rupay" } });
  return r.body.transaction.transaction_id;
}

const finalize = (id) =>
  call("POST", "/api/finalize", { code: shop.shop_code, body: { transaction_id: id, phone: "9876543210" } });

test("a new shop is on the free plan", async () => {
  const r = await call("GET", "/api/shop", { code: shop.shop_code });
  assert.equal(r.body.shop.auto_whatsapp, false);
});

test("a free shop's bill never reaches the paid sender; the app gets the free flow", async () => {
  sent.length = 0;
  const r = await finalize(await sale());
  assert.equal(r.status, 200);
  assert.equal(r.body.delivery_status, "simulated");
  assert.equal(r.body.send_result.reason, "free_plan");
  assert.equal(sent.length, 0, "nothing was sent from the server");
  assert.ok(r.body.bill_filename, "the bill still exists for the app to share");
});

test("the owner cannot switch automatic WhatsApp on for themselves", async () => {
  const r = await call("PATCH", "/api/shop", { code: shop.shop_code, body: { auto_whatsapp: true } });
  assert.equal(r.status, 400, "no allowed field was sent");
  const after = await call("GET", "/api/shop", { code: shop.shop_code });
  assert.equal(after.body.shop.auto_whatsapp, false);
});

test("only the founder can switch it on, and only with a real boolean", async () => {
  let r = await call("PATCH", `/api/admin/shops/${shop.shop_id}`, { body: { auto_whatsapp: true } });
  assert.equal(r.status, 403, "no admin token");

  r = await call("PATCH", `/api/admin/shops/${shop.shop_id}`, { admin: "test-admin-token", body: { auto_whatsapp: "false" } });
  assert.equal(r.status, 400, 'the string "false" is not a boolean');

  r = await call("PATCH", `/api/admin/shops/${shop.shop_id}`, { admin: "test-admin-token", body: { auto_whatsapp: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.shop.auto_whatsapp, true);
});

test("a premium shop's bill goes through the sender", async () => {
  sent.length = 0;
  const r = await finalize(await sale());
  assert.equal(r.status, 200);
  assert.equal(r.body.delivery_status, "sent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].phone, "9876543210");
  assert.equal(sent[0].shopName, "Plan Shop");
});

test("switching it off again returns the shop to the free flow", async () => {
  await call("PATCH", `/api/admin/shops/${shop.shop_id}`, { admin: "test-admin-token", body: { auto_whatsapp: false } });
  sent.length = 0;
  const r = await finalize(await sale());
  assert.equal(r.body.delivery_status, "simulated");
  assert.equal(sent.length, 0);
});
