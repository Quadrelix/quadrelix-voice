// Run with: npm test
//
// The Meta Cloud API sender, with fetch stubbed so nothing leaves the machine.
// What matters: the bill goes out as the approved TEMPLATE (never free-form text,
// which WhatsApp refuses outside a 24 h window), the payload is exactly what Meta
// expects, and every failure surfaces as an error so the sale is marked failed and
// the app falls back to the manual share instead of claiming it was sent.

const test = require("node:test");
const assert = require("node:assert/strict");

const wa = require("../src/services/whatsapp");

const ENV = {
  WHATSAPP_PROVIDER: "meta",
  META_WA_TOKEN: "test-token-not-real",
  META_WA_PHONE_ID: "1234567890",
  META_WA_TEMPLATE: "bill_receipt",
  META_WA_LANG: "hi",
  PUBLIC_BASE_URL: "https://api.example.com/",
};

function withEnv(t, env) {
  const saved = {};
  for (const key of Object.keys(ENV)) saved[key] = process.env[key];
  for (const key of Object.keys(ENV)) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  t.after(() => {
    for (const key of Object.keys(ENV)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
}

const send = (over = {}) =>
  wa.sendBillOnWhatsApp({
    phone: "98765 43210",
    billImagePath: "C:\\bills\\bill_abc.png",
    totalAmount: 1250,
    shopName: "Pankhudi Saree Center",
    ...over,
  });

test("sends the bill as an approved template with the image in the header", async (t) => {
  withEnv(t, ENV);
  let call;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    call = { url, init, body: JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.XYZ" }] }) };
  });

  const out = await send();

  assert.deepEqual(out, { status: "sent", provider: "meta", id: "wamid.XYZ" });
  assert.equal(call.url, "https://graph.facebook.com/v21.0/1234567890/messages");
  assert.equal(call.init.headers.Authorization, "Bearer test-token-not-real");
  assert.equal(call.body.messaging_product, "whatsapp");
  assert.equal(call.body.to, "919876543210", "10-digit number gets the India code");
  assert.equal(call.body.type, "template");
  assert.equal(call.body.template.name, "bill_receipt");
  assert.equal(call.body.template.language.code, "hi");
  const [header, body] = call.body.template.components;
  assert.equal(header.type, "header");
  assert.equal(header.parameters[0].image.link, "https://api.example.com/bills/bill_abc.png");
  assert.deepEqual(body.parameters.map((p) => p.text), ["Pankhudi Saree Center", "1250"]);
});

test("a shop name with line breaks cannot make Meta reject the template", () => {
  const payload = wa.buildMetaPayload({
    phone: "9876543210", imageUrl: "https://x/y.png", totalAmount: 10,
    shopName: "Shop\nName\twith     gaps", template: "t", lang: "hi",
  });
  assert.equal(payload.template.components[1].parameters[0].text, "Shop Name with   gaps");
});

test("a Meta error becomes a failed send, with the code but never the token", async (t) => {
  withEnv(t, ENV);
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: { code: 132001, message: "Template name does not exist" } }),
  }));

  await assert.rejects(send(), (err) => {
    assert.match(err.message, /132001/);
    assert.match(err.message, /Template name does not exist/);
    assert.doesNotMatch(err.message, /test-token-not-real/);
    return true;
  });
});

test("a 200 with no message id is not reported as sent", async (t) => {
  withEnv(t, ENV);
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, status: 200, json: async () => ({}) }));
  await assert.rejects(send(), /no message id/);
});

test("a network failure is an error, not a silent success", async (t) => {
  withEnv(t, ENV);
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(send(), /did not respond \(network\)/);
});

test("a timeout is reported as a timeout", async (t) => {
  withEnv(t, ENV);
  t.mock.method(globalThis, "fetch", async () => {
    const err = new Error("aborted");
    err.name = "TimeoutError";
    throw err;
  });
  await assert.rejects(send(), /did not respond \(timeout\)/);
});

test("missing settings fail before any request is made", async (t) => {
  withEnv(t, { ...ENV, META_WA_TOKEN: undefined });
  const fetchCall = t.mock.method(globalThis, "fetch", async () => { throw new Error("must not be called"); });
  await assert.rejects(send(), /not set up/);
  assert.equal(fetchCall.mock.callCount(), 0);
});

test("the boot check lists exactly what is missing for meta", (t) => {
  withEnv(t, { WHATSAPP_PROVIDER: "meta", META_WA_TOKEN: "x" });
  process.env.WHATSAPP_PROVIDER = "meta";
  const problems = wa.checkWhatsAppConfig();
  assert.equal(problems.length, 1);
  assert.match(problems[0], /META_WA_PHONE_ID/);
  assert.match(problems[0], /META_WA_TEMPLATE/);
  assert.match(problems[0], /PUBLIC_BASE_URL/);
  assert.doesNotMatch(problems[0], /META_WA_TOKEN/);
});

test("the boot check refuses a non-https image base URL", (t) => {
  withEnv(t, { ...ENV, PUBLIC_BASE_URL: "http://192.168.1.5:3000" });
  process.env.WHATSAPP_PROVIDER = "meta";
  assert.match(wa.checkWhatsAppConfig().join(" "), /https/);
});

test("a fully configured meta setup has no boot problems", (t) => {
  withEnv(t, ENV);
  process.env.WHATSAPP_PROVIDER = "meta";
  assert.deepEqual(wa.checkWhatsAppConfig(), []);
});
