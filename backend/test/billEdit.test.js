// Run with: npm test
//
// What a spoken sentence does to a bill that already has lines on it. The model
// decides; these tests pin down what we do with its answer and what we refuse to
// trust, so a hallucinated line number or a junk price cannot reach a receipt.

const test = require("node:test");
const assert = require("node:assert");

const { actionsFromLLMJson } = require("../src/services/parser");
const { applyActions, hasEditCue } = require("../src/services/billEdit");

const toStored = (p) => ({
  product_name: p.product,
  quantity: p.quantity,
  unit: p.unit ?? null,
  price: p.price,
  product_id: p.product_id ?? null,
  purchase_price: p.purchase_price ?? null,
  line_total: p.price != null ? p.quantity * p.price : null,
});

const bill = () => [
  { product_name: "Saree", quantity: 2, unit: null, price: 100, line_total: 200 },
  { product_name: "Pant", quantity: 3, unit: null, price: null, line_total: null },
];

// --- actionsFromLLMJson: what we accept from the model ----------------------

test("chatter is ignored, not turned into a product", () => {
  const out = actionsFromLLMJson(JSON.stringify({ is_sale_talk: false, actions: [] }), 2);
  assert.deepStrictEqual(out, { isSaleTalk: false, actions: [], reply: "", clarify: false });
});

test("when the model is unsure it asks one question and changes nothing", () => {
  const raw = JSON.stringify({
    is_sale_talk: true,
    needs_clarification: true,
    reply: "Saree ka rate 100 hai ya 200?",
    actions: [{ op: "update", index: 0, price: 100 }], // must not be applied
  });
  const out = actionsFromLLMJson(raw, 2);
  assert.strictEqual(out.clarify, true);
  assert.deepStrictEqual(out.actions, []);
  assert.strictEqual(out.reply, "Saree ka rate 100 hai ya 200?");
});

test("a clarification with no question to ask is not trusted", () => {
  const raw = JSON.stringify({
    is_sale_talk: true,
    needs_clarification: true,
    reply: "",
    actions: [{ op: "add", product: "Saree", quantity: 1 }],
  });
  const out = actionsFromLLMJson(raw, 0);
  assert.strictEqual(out.clarify, false);
  assert.strictEqual(out.actions.length, 1);
});

test("the spoken confirmation comes through, and only when something was done", () => {
  const done = actionsFromLLMJson(
    JSON.stringify({ is_sale_talk: true, reply: "Saree 3 kar diya.", actions: [{ op: "update", index: 0, quantity: 3 }] }),
    2
  );
  assert.strictEqual(done.reply, "Saree 3 kar diya.");
  const nothing = actionsFromLLMJson(
    JSON.stringify({ is_sale_talk: true, reply: "Theek hai", actions: [{ op: "update", index: 9, quantity: 3 }] }),
    2
  );
  assert.strictEqual(nothing.reply, "", "no reply claiming a change that was dropped");
});

test("an update needs a real line; a made-up line number is dropped", () => {
  const raw = JSON.stringify({
    is_sale_talk: true,
    actions: [
      { op: "update", index: 0, quantity: 3 },
      { op: "update", index: 9, quantity: 3 }, // no such line
      { op: "remove", index: -1 },
    ],
  });
  const out = actionsFromLLMJson(raw, 2);
  assert.strictEqual(out.actions.length, 1);
  assert.strictEqual(out.actions[0].index, 0);
});

test("the good actions survive one bad action in the same sentence", () => {
  const raw = JSON.stringify({
    is_sale_talk: true,
    actions: [
      { op: "add", product: "Dupatta", quantity: 1, price: 50 },
      { op: "add", product: "Kurta", quantity: -2 }, // unusable quantity
      { op: "add", quantity: 1 }, // no name
      { op: "add", product: "Shawl", quantity: 1, price: "abc" }, // unusable price
    ],
  });
  const out = actionsFromLLMJson(raw, 0);
  assert.deepStrictEqual(out.actions.map((a) => a.product), ["Dupatta"]);
});

test("a line can only be touched once per sentence", () => {
  const raw = JSON.stringify({
    is_sale_talk: true,
    actions: [
      { op: "update", index: 0, quantity: 3 },
      { op: "remove", index: 0 },
    ],
  });
  assert.strictEqual(actionsFromLLMJson(raw, 2).actions.length, 1);
});

test("an update that changes nothing is dropped", () => {
  const raw = JSON.stringify({ is_sale_talk: true, actions: [{ op: "update", index: 0 }] });
  assert.strictEqual(actionsFromLLMJson(raw, 2).actions.length, 0);
});

test("a missing price stays missing on an add", () => {
  const raw = JSON.stringify({ is_sale_talk: true, actions: [{ op: "add", product: "Aam", quantity: 2, unit: "kilo" }] });
  assert.strictEqual(actionsFromLLMJson(raw, 0).actions[0].price, null);
});

test("an empty or non-JSON reply is an error, so the caller can fall back", () => {
  assert.throws(() => actionsFromLLMJson("", 0));
  assert.throws(() => actionsFromLLMJson("not json", 0));
});

// --- applyActions: what lands on the bill ----------------------------------

test("saying the same product again corrects the line instead of adding one", () => {
  const { items } = applyActions(bill(), [{ op: "update", index: 0, quantity: 3, price: null }], toStored);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].quantity, 3);
  assert.strictEqual(items[0].price, 100); // price not restated -> kept
  assert.strictEqual(items[0].line_total, 300);
});

test("a spoken price fills a line that had none and totals it", () => {
  const { items } = applyActions(bill(), [{ op: "update", index: 1, quantity: null, price: 200 }], toStored);
  assert.strictEqual(items[1].price, 200);
  assert.strictEqual(items[1].line_total, 600);
});

test("a line with no price keeps a null total, which still blocks sending", () => {
  const { items } = applyActions(bill(), [{ op: "update", index: 1, quantity: 5, price: null }], toStored);
  assert.strictEqual(items[1].price, null);
  assert.strictEqual(items[1].line_total, null);
});

test("removing a line does not shift a later action onto the wrong line", () => {
  const { items, changes } = applyActions(
    bill(),
    [
      { op: "remove", index: 0 },
      { op: "update", index: 1, quantity: 7, price: 10 },
    ],
    toStored
  );
  assert.deepStrictEqual(items.map((i) => i.product_name), ["Pant"]);
  assert.strictEqual(items[0].quantity, 7);
  assert.deepStrictEqual(changes.map((c) => c.op), ["remove", "update"]);
});

test("new lines are appended after the existing ones", () => {
  const { items } = applyActions(
    bill(),
    [{ op: "add", product: "Dupatta", quantity: 1, unit: null, price: 50 }],
    toStored
  );
  assert.deepStrictEqual(items.map((i) => i.product_name), ["Saree", "Pant", "Dupatta"]);
});

test("the stored bill is not mutated in place", () => {
  const before = bill();
  applyActions(before, [{ op: "update", index: 0, quantity: 99, price: null }], toStored);
  assert.strictEqual(before[0].quantity, 2);
});

// --- describeChanges -------------------------------------------------------

test("the confirmation says what happened to the bill, line by line", () => {
  const { describeChanges } = require("../src/services/billEdit");
  const said = describeChanges([
    { op: "add", product_name: "Dupatta", quantity: 1, price: 50 },
    { op: "update", product_name: "Saree", quantity: 3, price: 100 },
    { op: "remove", product_name: "Pant" },
    { op: "add", product_name: "Aam", quantity: 2, price: null },
  ]);
  assert.strictEqual(said, "Dupatta 1 x ₹50 jod diya, Saree: 3 x ₹100, Pant hata diya, Aam 2 jod diya");
  assert.strictEqual(describeChanges([]), "");
});

// --- hasEditCue ------------------------------------------------------------

test("edit words are recognised even without a digit", () => {
  for (const said of ["saree hata do", "pant nikal do", "wo galat tha", "cancel karo", "साड़ी हटा दो"]) {
    assert.strictEqual(hasEditCue(said), true, said);
  }
  for (const said of ["haan theek hai", "kitna hua", "", undefined]) {
    assert.strictEqual(hasEditCue(said), false, String(said));
  }
});
