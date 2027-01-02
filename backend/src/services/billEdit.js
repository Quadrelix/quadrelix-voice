// Applies what interpretUtterance decided to a bill. Pure, so a wrong edit is
// reproducible in a test instead of only on a customer's receipt.

const { intoLineUnit } = require("./units");
const { roundMoney, formatMoney } = require("./money");
const { autoFillPrices } = require("./productMatch");

/**
 * applyActions(items, actions, toStored) -> { items, changes }
 *
 * `items` is the stored shape already on the bill. Action indexes refer to that
 * array as it was when the shopkeeper spoke, so removals never shift a later
 * action onto the wrong line: edits happen in place, removals are filtered out at
 * the end, and new lines are appended after.
 *
 * `toStored` turns an "add" action into a stored line. It is passed in so this
 * file does not have to know about catalog links or cost snapshots.
 *
 * `changes` is what the app can read back to the shopkeeper:
 *   [{ op, product_name, quantity?, price? }]
 */
function applyActions(items, actions, toStored) {
  const next = (items || []).map((item) => ({ ...item }));
  const removed = new Set();
  const added = [];
  const changes = [];

  for (const action of actions || []) {
    if (action.op === "add") {
      const line = toStored({
        product: action.product,
        quantity: action.quantity,
        unit: action.unit ?? null,
        price: action.price ?? null,
        product_id: action.product_id,
        purchase_price: action.purchase_price,
      });
      added.push(line);
      changes.push({ op: "add", product_name: line.product_name, quantity: line.quantity, price: line.price });
      continue;
    }

    const line = next[action.index];
    if (!line) continue;

    if (action.op === "remove") {
      removed.add(action.index);
      changes.push({ op: "remove", product_name: line.product_name });
      continue;
    }

    if (action.quantity != null && action.price == null && line.price != null) {
      Object.assign(line, intoLineUnit(line, action.quantity, action.unit));
    } else {
      if (action.quantity != null) line.quantity = action.quantity;
      if (action.unit) line.unit = action.unit;
    }
    if (action.price != null) line.price = action.price;
    // line_total follows whatever quantity and price are now. A line that still
    // has no price keeps a null total, which is what blocks sending the bill.
    line.line_total = line.price != null ? roundMoney(line.quantity * line.price) : null;
    changes.push({
      op: "update",
      product_name: line.product_name,
      quantity: line.quantity,
      price: line.price,
    });
  }

  return {
    items: next.filter((_, i) => !removed.has(i)).concat(added),
    changes,
  };
}

const NAME_MAX = 80;

function invalid(message) {
  return Object.assign(new Error(message), { code: "bad_item" });
}

function numberFrom(value, field, { above }) {
  const n = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(n) || (above ? n <= 0 : n < 0)) {
    throw invalid(`${field} must be a number ${above ? "above" : "of at least"} 0`);
  }
  return n;
}

/**
 * editLine(line, patch, products) -> the line as the shopkeeper typed it
 *
 * `patch` holds only what changed: { name?, quantity?, price?, line_total? }.
 * `line_total` is the amount for the whole line ("250 gram for ₹12"): the rate is
 * worked out from it, and the typed amount is kept exactly.
 */
function editLine(line, patch, products) {
  const next = { ...line };
  if (patch.quantity !== undefined) {
    next.quantity = Math.round(numberFrom(patch.quantity, "quantity", { above: true }) * 1000) / 1000;
    if (next.quantity === 0) throw invalid("quantity must be a number above 0");
  }
  if (patch.price !== undefined) next.price = numberFrom(patch.price, "price", { above: false });

  if (patch.name !== undefined) {
    const name = String(patch.name ?? "").replace(/\s+/g, " ").trim();
    if (!name || [...name].length > NAME_MAX) throw invalid(`name must be 1 to ${NAME_MAX} characters`);
    if (name !== line.product_name) {
      // Another name is another product: its stock and cost must not stay those
      // of the old one. A missing price can come from the catalogue, as for speech.
      const hasAmount = patch.line_total !== undefined;
      const found = { product: name, quantity: next.quantity, unit: next.unit ?? null, price: hasAmount ? 0 : next.price };
      autoFillPrices([found], products);
      next.product_name = name;
      next.product_id = found.product_id ?? null;
      next.purchase_price = found.purchase_price ?? null;
      next.quantity = found.quantity;
      next.unit = found.unit;
      if (!hasAmount) next.price = found.price;
    }
  }

  if (patch.line_total !== undefined) {
    const amount = roundMoney(numberFrom(patch.line_total, "line_total", { above: false }));
    // Four decimals: enough for ₹10 / 3 to still come to ₹10.
    next.price = Math.round((amount / next.quantity) * 10000) / 10000;
    next.line_total = amount;
  } else {
    next.line_total = next.price != null ? roundMoney(next.quantity * next.price) : null;
  }
  return next;
}

// Is this still the line the shopkeeper was looking at? Speech may have changed
// the bill while the form was open.
function sameLine(line, seen) {
  return Boolean(line && seen) &&
    line.product_name === seen.product_name &&
    line.quantity === seen.quantity &&
    (line.unit ?? null) === (seen.unit ?? null) &&
    (line.price ?? null) === (seen.price ?? null);
}

const money = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/**
 * One Hinglish sentence saying what actually happened to the bill, built from
 * the applied changes and nothing else. The model's own wording is deliberately
 * not used for this: a confirmation that disagrees with the bill ("Kurta 2 kar
 * diya" when it now says 1) is worse than none.
 */
function describeChanges(changes) {
  const parts = (changes || []).map((c) => {
    const priced = c.price != null ? ` x ₹${formatMoney(c.price)}` : "";
    if (c.op === "remove") return `${c.product_name} hata diya`;
    if (c.op === "update") return `${c.product_name}: ${money(c.quantity)}${priced}`;
    return `${c.product_name} ${money(c.quantity)}${priced} jod diya`;
  });
  return parts.join(", ");
}

// Words that can change a bill without containing a single digit ("saree hata
// do"). The hands-free gate normally wants a number, so these are let through.
const EDIT_CUE = /(hata|hatao|nikal|cancel|remove|delete|mat likh|galat|sorry|badal|हटा|निकाल|गलत|बदल)/i;

function hasEditCue(text) {
  return typeof text === "string" && EDIT_CUE.test(text);
}

module.exports = { applyActions, editLine, sameLine, hasEditCue, describeChanges };
