// The one place money is rounded and written. Quantities can be fractional, so
// 0.7 x 45 comes out of JavaScript as 31.499999999999996, and that must never
// reach a bill, a UPI QR or a report.

// To whole paise. toPrecision first: 1.005 * 100 is 100.49999999999999.
function roundMoney(value) {
  return Math.round(Number((value * 100).toPrecision(15))) / 100;
}

// "1250", "31.50". A rate finer than a paisa (0.048 per gram) is shown as it is,
// because rounding it would print a rate that does not give the line total.
function formatMoney(value) {
  const n = Number(value);
  const rounded = roundMoney(n);
  if (Math.abs(rounded - n) > 1e-9) return String(n);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

module.exports = { roundMoney, formatMoney };
