// POST /api/products refuses stock it cannot read, instead of storing 0 (#36).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "products-"));
process.env.DB_FILE = path.join(tmp, "db.json");
process.env.BILLS_DIR = path.join(tmp, "bills");
process.env.UPLOAD_DIR = path.join(tmp, "uploads");
delete process.env.ALLOW_LEGACY_SHOP;

const db = require("../src/db/db");
const app = require("../src/app");

let server;
let base;
let shop;

test.before(async () => {
  await db.init();
  shop = await db.createShop({ shop_name: "Shop A" });
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const add = (body) =>
  fetch(`${base}/api/products`, {
    method: "POST",
    headers: { "X-Shop-Code": shop.shop_code, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

test("unreadable or negative stock is a 400 and nothing is saved", async () => {
  for (const field of ["stock_qty", "min_stock_level"]) {
    for (const value of ["12 kg", -1, true]) {
      const res = await add({ name: "Sugar", [field]: value });
      assert.equal(res.status, 400, `${field}=${value}`);
    }
  }
  assert.equal((await db.listProducts(shop.shop_id)).length, 0);
});

test("whole, fractional and blank stock are accepted", async () => {
  for (const body of [{ stock_qty: 12 }, { stock_qty: 2.5 }, { stock_qty: "", min_stock_level: null }, {}]) {
    assert.equal((await add({ name: "Sugar", ...body })).status, 201);
  }
});
