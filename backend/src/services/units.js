// A catalogue price and a stock count are for ONE BASE UNIT of the product:
// per kilo for weighed goods, per piece for counted ones. A spoken "250 gram"
// or "1 dozen" has to be turned into that base unit before it is multiplied by
// a catalogue price or taken off stock, or 250 gram of sugar bills as 250 kilo.
//
// Every other unit (kilo, litre, packet, metre...) already is the unit the shop
// prices and counts in, and passes through unchanged.

const CONVERSIONS = {
  gram: { base: "kilo", factor: 0.001 },
  "ग्राम": { base: "किलो", factor: 0.001 },
  dozen: { base: "piece", factor: 12 },
  "दर्जन": { base: "पीस", factor: 12 },
};

// Same unit in the two scripts, for comparing only.
const FAMILY = { "किलो": "kilo", "पीस": "piece", "नग": "piece" };

// Grams to kilos leaves float dust (0.1 + 0.2); three decimals is one gram.
const round = (n) => Math.round(n * 1000) / 1000;

function toBase(quantity, unit) {
  const rule = CONVERSIONS[unit];
  return rule
    ? { quantity: round(quantity * rule.factor), unit: rule.base }
    : { quantity, unit: unit ?? null };
}

// How much a bill line takes off stock (and costs), in the product's base unit.
function stockQuantity(item) {
  return toBase(item.quantity || 0, item.unit).quantity;
}

const familyOf = (unit) => {
  const base = toBase(1, unit).unit;
  return FAMILY[base] ?? base ?? "piece";
};

/**
 * A new quantity was spoken for a line that already has a price, with no new
 * price: express it in the unit that price is for. "Sugar ₹45 (per kilo)" then
 * "500 gram kar do" means 0.5 kilo, not 500 x ₹45.
 */
function intoLineUnit(line, quantity, unit) {
  const same = { quantity, unit: unit ?? line.unit ?? null };
  if (!unit || unit === line.unit) return same;
  const spoken = toBase(1, unit);
  if (line.unit == null) {
    return CONVERSIONS[unit] ? toBase(quantity, unit) : same;
  }
  if (familyOf(unit) !== familyOf(line.unit)) return same;
  const lineFactor = toBase(1, line.unit).quantity;
  return { quantity: round((quantity * spoken.quantity) / lineFactor), unit: line.unit };
}

module.exports = { toBase, stockQuantity, intoLineUnit };
