// Matches a freshly parsed spoken item against the owner's product catalog, so
// a price the shopkeeper didn't say can still be filled from the catalog — the
// single biggest friction in the voice flow is "Price?" blocking the send.
//
// Matching is deliberately conservative: when two catalog products could both
// be the match, this returns null and the item stays unpriced. A wrongly
// auto-filled price lands on a real bill with nobody watching; an unfilled
// price just makes the shopkeeper say the number out loud. Every tier below
// keeps that bias.

const { toBase } = require("./units");

const normalize = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[.,।!?'"()\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const words = (s) => normalize(s).split(" ").filter(Boolean);

/**
 * findCatalogMatch(products, { product, brand }) -> catalog entry or null
 *
 * Tier 1 — exact name. Several products sharing a name is normal (same soap,
 * different brands); brand words disambiguate when they were spoken.
 * Tier 2 — every spoken word is part of the catalog name: "namak" matches a
 * catalog "Tata Namak" (the brand word counts as part of the name here). Unique
 * hit wins; two or more hits is ambiguous -> null. Never the other way round:
 * "aam papad" is not "Aam", and an extra spoken word means another product.
 */
function findCatalogMatch(products, { product, brand } = {}) {
  if (!product || !Array.isArray(products) || !products.length) return null;

  const query = normalize(product);
  const queryWords = words(product);
  const brandWords = words(brand || "");

  // A spoken brand word must appear in the product's own words. It can VETO an
  // exact-name hit: "Lux ... sabun" with both a generic "Sabun" and a "Lux
  // Sabun" in the catalog means the Lux one — the generic exact match loses.
  const brandOk = (p) => {
    if (!brandWords.length) return true;
    const pWords = new Set([...words(p.name), ...words(p.brand)]);
    return brandWords.every((w) => pWords.has(w));
  };

  // Tier 1 — exact name (brand-vetoed).
  const exact = products.filter((p) => normalize(p.name) === query && brandOk(p));
  if (exact.length === 1) return exact[0];

  // Tier 2 — the spoken words all sit inside the catalog name ("namak" finds
  // "Tata Namak"). Unique hit wins; two or more is ambiguous -> null.
  const subset = products.filter((p) => {
    if (!brandOk(p)) return false;
    const pWords = [...words(p.name), ...words(p.brand)];
    if (!pWords.length || !queryWords.length) return false;
    const pSet = new Set(pWords);
    return queryWords.every((w) => pSet.has(w));
  });
  if (subset.length === 1) return subset[0];
  return null; // ambiguous, or nothing matched
}

/**
 * autoFillPrices(parsedItems, products) -> filledCount
 *
 * For every item that matches a catalog product, links product_id + a
 * purchase_price SNAPSHOT (used for profit and stock deduction later). Items
 * without a spoken price additionally get the catalog's selling price —
 * a price the shopkeeper said out loud is never overwritten: they may be
 * quoting a discount, or the catalog may simply be stale.
 *
 * A matched product with NO fixed selling price (selling_price null) leaves
 * the item's price null — the shopkeeper says the number at billing time.
 * The match still counts as catalog-linked, just not as price-filled.
 */
function fillCataloguePrice(item, match) {
  if (item.price != null || match.selling_price == null) return false;
  // The catalogue price is per base unit: bill "250 gram" as 0.25 kilo.
  Object.assign(item, toBase(item.quantity, item.unit));
  item.price = match.selling_price;
  return true;
}

function autoFillPrices(parsedItems, products) {
  const items = Array.isArray(parsedItems) ? parsedItems : [];
  let filled = 0;
  for (const item of items) {
    const match = findCatalogMatch(products, { product: item.product, brand: item.brand });
    if (!match) continue;
    item.product_id = match.product_id;
    item.purchase_price = match.purchase_price ?? null;
    if (fillCataloguePrice(item, match)) filled++;
  }
  return filled;
}

/**
 * linkToCatalog(addActions, products) -> filledCount
 *
 * For lines the model just decided to ADD. When it names a catalog product
 * (`catalogName`: "sari" heard, "Saree" in the catalog), that choice is trusted
 * ONLY if the name is an exact entry in this shop's catalog and unambiguous.
 * Then the line takes the catalog's name, product_id (so stock goes down when
 * the bill is sent) and cost snapshot. The model can therefore pick between
 * existing products but can never invent a link.
 *
 * Everything else falls back to the conservative word matcher above.
 */
function linkToCatalog(addActions, products) {
  const list = Array.isArray(products) ? products : [];
  const rest = [];
  let filled = 0;

  for (const action of addActions || []) {
    const wanted = action.catalogName ? normalize(action.catalogName) : "";
    const hits = wanted ? list.filter((p) => normalize(p.name) === wanted) : [];
    if (hits.length !== 1) {
      rest.push(action);
      continue;
    }
    const match = hits[0];
    action.product = match.name;
    action.product_id = match.product_id;
    action.purchase_price = match.purchase_price ?? null;
    if (fillCataloguePrice(action, match)) filled++;
  }

  return filled + autoFillPrices(rest, list);
}

module.exports = { findCatalogMatch, autoFillPrices, linkToCatalog, normalize };
