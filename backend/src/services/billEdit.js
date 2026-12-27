// Applies what interpretUtterance decided to a bill. Pure, so a wrong edit is
// reproducible in a test instead of only on a customer's receipt.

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

    if (action.quantity != null) line.quantity = action.quantity;
    if (action.unit) line.unit = action.unit;
    if (action.price != null) line.price = action.price;
    // line_total follows whatever quantity and price are now. A line that still
    // has no price keeps a null total, which is what blocks sending the bill.
    line.line_total = line.price != null ? line.quantity * line.price : null;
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

// Words that can change a bill without containing a single digit ("saree hata
// do"). The hands-free gate normally wants a number, so these are let through.
const EDIT_CUE = /(hata|hatao|nikal|cancel|remove|delete|mat likh|galat|sorry|badal|हटा|निकाल|गलत|बदल)/i;

function hasEditCue(text) {
  return typeof text === "string" && EDIT_CUE.test(text);
}

module.exports = { applyActions, hasEditCue };
