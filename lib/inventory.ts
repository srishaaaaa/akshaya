/**
 * Loose / packaged inventory: units, conversions, labels and price maths.
 *
 * Stock is stored in one base unit per measure so weight, volume and counts never mix:
 *   WEIGHT -> milligrams (mg)   1 g = 1,000 mg, 1 kg = 1,000,000 mg
 *   VOLUME -> millilitres (ml)  1 L = 1,000 ml
 *   COUNT  -> whole units (packs / pieces)
 *
 * A LOOSE selling option keeps its stock in mg or ml and is priced per its configured unit
 * (e.g. ₹700 per kg). A PACKAGED option keeps its stock as a whole number of packs and is
 * priced per pack. This file is pure (no React, no database) so it can be unit tested.
 */

export type SellType = 'LOOSE' | 'PACKAGED';
export type Measure = 'WEIGHT' | 'VOLUME' | 'COUNT';
export type Unit = 'mg' | 'g' | 'kg' | 'ml' | 'l' | 'piece' | 'packet' | 'bottle' | 'box';
export type PackType = 'packet' | 'bottle' | 'box' | 'piece' | 'jar' | 'pouch';

type UnitInfo = { unit: Unit; label: string; measure: Measure; factor: number; name: string };

/** factor = how many base units one of this unit holds. */
export const UNITS: Record<Unit, UnitInfo> = {
  mg: { unit: 'mg', label: 'mg', measure: 'WEIGHT', factor: 1, name: 'Milligram' },
  g: { unit: 'g', label: 'g', measure: 'WEIGHT', factor: 1_000, name: 'Gram' },
  kg: { unit: 'kg', label: 'kg', measure: 'WEIGHT', factor: 1_000_000, name: 'Kilogram' },
  ml: { unit: 'ml', label: 'ml', measure: 'VOLUME', factor: 1, name: 'Millilitre' },
  l: { unit: 'l', label: 'L', measure: 'VOLUME', factor: 1_000, name: 'Litre' },
  piece: { unit: 'piece', label: 'piece', measure: 'COUNT', factor: 1, name: 'Piece' },
  packet: { unit: 'packet', label: 'packet', measure: 'COUNT', factor: 1, name: 'Packet' },
  bottle: { unit: 'bottle', label: 'bottle', measure: 'COUNT', factor: 1, name: 'Bottle' },
  box: { unit: 'box', label: 'box', measure: 'COUNT', factor: 1, name: 'Box' },
};

export const WEIGHT_UNITS: Unit[] = ['mg', 'g', 'kg'];
export const VOLUME_UNITS: Unit[] = ['ml', 'l'];
export const COUNT_UNITS: Unit[] = ['piece', 'packet', 'bottle', 'box'];
/** Loose goods are sold by weight or volume only. */
export const LOOSE_UNITS: Unit[] = [...WEIGHT_UNITS, ...VOLUME_UNITS];
/** A pack's size can be a weight, a volume or a count (e.g. a box of 10 pieces). */
export const PACK_SIZE_UNITS: Unit[] = [...WEIGHT_UNITS, ...VOLUME_UNITS, 'piece'];
export const PACK_TYPES: PackType[] = ['packet', 'bottle', 'box', 'jar', 'pouch', 'piece'];

export const isUnit = (u: unknown): u is Unit => typeof u === 'string' && u in UNITS;

export const normalizeUnit = (u: unknown): Unit | null => {
  const s = String(u ?? '').trim().toLowerCase();
  if (s === 'ltr' || s === 'litre' || s === 'liter' || s === 'lt') return 'l';
  if (s === 'gm' || s === 'gram' || s === 'grams') return 'g';
  if (s === 'kilogram' || s === 'kgs') return 'kg';
  if (s === 'pcs' || s === 'pc' || s === 'pieces') return 'piece';
  return isUnit(s) ? s : null;
};

export const measureOf = (u: Unit): Measure => UNITS[u].measure;
export const unitLabel = (u: Unit | null | undefined): string => (u && UNITS[u] ? UNITS[u].label : '');
export const baseUnitLabel = (m: Measure): string => (m === 'WEIGHT' ? 'mg' : m === 'VOLUME' ? 'ml' : 'units');

/** Units a quantity of this measure may be entered in (never crosses weight <-> volume). */
export const unitsForMeasure = (m: Measure): Unit[] =>
  m === 'WEIGHT' ? WEIGHT_UNITS : m === 'VOLUME' ? VOLUME_UNITS : COUNT_UNITS;

/** Same measure? (kg <-> g yes, kg <-> L never.) */
export const sameMeasure = (a: Unit, b: Unit): boolean => measureOf(a) === measureOf(b);

/** Rounds to 3 decimals in the base unit (0.001 mg / 0.001 ml), which is what the database keeps. */
export const roundBase = (n: number): number => Math.round(n * 1000) / 1000;
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Converts an amount in `unit` to the base unit of its measure. */
export function toBase(qty: number, unit: Unit): number {
  return roundBase(Number(qty) * UNITS[unit].factor);
}

/** Converts a base-unit amount into `unit`. */
export function fromBase(base: number, unit: Unit): number {
  // Divide via integers where possible to avoid float drift (e.g. 9_625_000 / 1_000_000).
  return Number((Number(base) / UNITS[unit].factor).toFixed(9)) * 1;
}

/** Converts between two units of the same measure. Throws for weight <-> volume. */
export function convert(qty: number, from: Unit, to: Unit): number {
  if (!sameMeasure(from, to)) {
    throw new Error(`Cannot convert ${unitLabel(from)} to ${unitLabel(to)}: weight, volume and counts never mix.`);
  }
  return fromBase(toBase(qty, from), to);
}

const trimNum = (n: number, maxDecimals = 3): string =>
  Number(n.toFixed(maxDecimals)).toLocaleString('en-IN', { maximumFractionDigits: maxDecimals });

/**
 * Human-friendly quantity from a base amount: 9,900,000 mg -> "9.9 kg", 100,000 mg -> "100 g",
 * 250 ml -> "250 ml", 4,750 ml -> "4.75 L". Counts get the pack word.
 */
export function formatBaseQty(base: number, measure: Measure, countWord = 'pack'): string {
  const b = Number(base) || 0;
  const abs = Math.abs(b);
  if (measure === 'WEIGHT') {
    if (abs >= 1_000_000) return `${trimNum(b / 1_000_000)} kg`;
    if (abs >= 1_000) return `${trimNum(b / 1_000)} g`;
    return `${trimNum(b)} mg`;
  }
  if (measure === 'VOLUME') {
    if (abs >= 1_000) return `${trimNum(b / 1_000)} L`;
    return `${trimNum(b)} ml`;
  }
  const n = Math.round(b);
  const plural = /(s|x|ch|sh)$/i.test(countWord) ? 'es' : 's';
  return `${n.toLocaleString('en-IN')} ${countWord}${Math.abs(n) === 1 ? '' : plural}`;
}

/** Pack type as the inventory shows it, with a capital: "Packet", "Box". The saved value stays as it is. */
export const packWord = (packType?: string | null): string => {
  const w = (packType || 'pack').trim().toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** A variant's name in Inventory: "100 g Packet" reads "100 g". Other pack types and a bare "Packet" stay as they are. */
export const variantDisplayName = (name: string): string =>
  name.replace(/\s+packets?$/i, '').trim() || name;

/** All packs of a product together: "10 Packets". Sizes sold in different pack types are counted as "Packs". */
export function totalPacksLabel(packs: { stockBase?: number | null; packType?: string | null }[]): string {
  const total = packs.reduce((n, p) => n + Math.max(0, Number(p.stockBase) || 0), 0);
  const words = new Set(packs.map((p) => packWord(p.packType)));
  return formatBaseQty(total, 'COUNT', words.size === 1 ? [...words][0] : 'Pack');
}

/**
 * Stock value at selling price: each option's stock now × its own selling price, added up.
 * missingPrice = options that are in stock but have no price in this list, so the total can say what it leaves out.
 */
export function stockValueAtPrice(options: { stock: number; price: number | null }[]): { value: number; missingPrice: number } {
  let value = 0;
  let missingPrice = 0;
  for (const o of options) {
    const stock = Math.max(0, Number(o.stock) || 0);
    const price = Math.max(0, Number(o.price) || 0);
    if (stock > 0 && price === 0) missingPrice += 1;
    value += stock * price;
  }
  return { value: Math.round(value * 100) / 100, missingPrice };
}

/**
 * One product is either Loose or Packaged. Returns why these options can't be saved, or null.
 * `saved` = selling types the product already has. Only a product that was saved with both (before that
 * choice was removed) may keep both.
 */
export function sellTypeProblem(next: SellType[], saved: SellType[] = []): string | null {
  const to = new Set(next);
  const from = new Set(saved);
  if (from.size > 1) return null;
  if (to.size > 1) return 'A product is either Loose or Packaged, not both. Add the other type as a separate product.';
  const [was] = [...from];
  if (was && !to.has(was)) {
    const name = (t: SellType) => (t === 'LOOSE' ? 'Loose' : 'Packaged');
    return `This product is saved as ${name(was)}. Add the ${name(was === 'LOOSE' ? 'PACKAGED' : 'LOOSE')} type as a separate product.`;
  }
  return null;
}

/** Same as formatBaseQty but starting from an amount in `unit`. */
export function formatQty(qty: number, unit: Unit, countWord?: string): string {
  const m = measureOf(unit);
  if (m === 'COUNT') return formatBaseQty(qty, 'COUNT', countWord || UNITS[unit].label);
  return formatBaseQty(toBase(qty, unit), m);
}

/** "100 g Pack", "1 L Bottle", "10 piece Box". */
export function packLabel(size: number, unit: Unit, packType?: string | null): string {
  const word = (packType || 'pack').trim();
  const nice = word.charAt(0).toUpperCase() + word.slice(1);
  // Counted packs read naturally: "Piece", "Box of 10" (not "1 piece Piece").
  if (measureOf(unit) === 'COUNT') return Number(size) === 1 ? nice : `${nice} of ${trimNum(Number(size))}`;
  return `${trimNum(Number(size))} ${unitLabel(unit)} ${nice}`;
}

/**
 * Amount for a loose sale: qty entered in `qtyUnit`, price per `priceUnit`.
 * (100 g at ₹700/kg) = (100 / 1000) × 700 = ₹70.
 */
export function looseAmount(qty: number, qtyUnit: Unit, pricePerUnit: number, priceUnit: Unit): number {
  if (!sameMeasure(qtyUnit, priceUnit)) {
    throw new Error(`Quantity in ${unitLabel(qtyUnit)} cannot be priced per ${unitLabel(priceUnit)}.`);
  }
  const inPriceUnits = toBase(qty, qtyUnit) / UNITS[priceUnit].factor;
  return round2(inPriceUnits * Number(pricePerUnit));
}

/** Packaged amount: packs × price per pack. */
export function packagedAmount(packs: number, pricePerPack: number): number {
  return round2(Number(packs) * Number(pricePerPack));
}

/** Base quantity one pack holds (only for weight / volume pack sizes). */
export function packBaseSize(size: number, unit: Unit): number {
  return toBase(size, unit);
}

/**
 * Loose quantity a packing run needs: packs × pack size, in the base unit.
 * Ten 100 g packets -> 1,000,000 mg (1 kg).
 */
export function packingRequirement(packs: number, packSize: number, packUnit: Unit, looseUnit: Unit): number {
  if (!sameMeasure(packUnit, looseUnit) || measureOf(looseUnit) === 'COUNT') {
    throw new Error(`A ${unitLabel(packUnit)} pack cannot be packed from loose stock kept in ${unitLabel(looseUnit)}.`);
  }
  if (!Number.isInteger(packs) || packs <= 0) throw new Error('Enter a whole number of packs to produce.');
  return roundBase(packs * toBase(packSize, packUnit));
}

/** Parses a user-typed positive number; returns null for blank / invalid / negative / zero. */
export function parsePositive(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Parses a non-negative number (0 allowed), null for invalid. */
export function parseNonNegative(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return 0;
  if (!/^\d*\.?\d+$/.test(s) && !/^\d+\.?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A selling option as the inventory screens and billing use it. */
export type StockItemView = {
  id: string;
  sellType: SellType;
  unit: Unit; // LOOSE: price/stock display unit. PACKAGED: unit of the pack size.
  packSize: number | null;
  packType: string | null;
  label: string;
  stockBase: number; // LOOSE: mg / ml. PACKAGED: packs.
  lowStockBase: number;
  price: number; // LOOSE: per `unit`. PACKAGED: per pack.
  cost: number;
  barcode: string | null;
  showInBilling: boolean;
  isActive: boolean;
};

/** Stock in display units: loose in its unit (9.9 kg -> 9.9), packaged in packs. */
export function displayStock(item: Pick<StockItemView, 'sellType' | 'unit' | 'stockBase'>): number {
  return item.sellType === 'LOOSE' ? fromBase(item.stockBase, item.unit) : Math.round(item.stockBase);
}

export function formatItemStock(item: Pick<StockItemView, 'sellType' | 'unit' | 'stockBase' | 'packType'>): string {
  if (item.sellType === 'LOOSE') return formatBaseQty(item.stockBase, measureOf(item.unit));
  return formatBaseQty(item.stockBase, 'COUNT', (item.packType || 'pack').toLowerCase());
}

/** "₹700.00 / kg" or "₹80.00 / packet". */
export function formatItemPrice(item: Pick<StockItemView, 'sellType' | 'unit' | 'packType' | 'price'>): string {
  const money = `₹${Number(item.price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return item.sellType === 'LOOSE' ? `${money} / ${unitLabel(item.unit)}` : `${money} / ${(item.packType || 'pack').toLowerCase()}`;
}

export function itemLabel(item: Pick<StockItemView, 'sellType' | 'unit' | 'packSize' | 'packType'> & { label?: string | null }): string {
  // A name saved as a bare number ("1000") says nothing about the pack: show its real size instead.
  const label = (item.label || '').trim();
  if (label && !/^[\d.,\s]+$/.test(label)) return label;
  if (item.sellType === 'LOOSE') return 'Loose';
  return packLabel(Number(item.packSize || 1), item.unit, item.packType);
}

/** Low when stock is at / below the alert level; out-of-stock always counts. Never compares across units. */
export function isItemLow(item: Pick<StockItemView, 'stockBase' | 'lowStockBase'>, fallbackPacks = 0, sellType: SellType = 'PACKAGED'): boolean {
  if (item.stockBase <= 0) return true;
  const limit = item.lowStockBase > 0 ? item.lowStockBase : sellType === 'PACKAGED' ? fallbackPacks : 0;
  return limit > 0 && item.stockBase <= limit;
}

/** Quantity shown on a bill line: "100 g", "2" (packs), "2 × 200 g" (fixed-price loose). */
export function formatLineQty(qty: number, unit: unknown, sellType?: unknown, tierQtyBase?: number | null): string {
  const u = normalizeUnit(unit);
  if (String(sellType || '').toUpperCase() === 'LOOSE' && u && measureOf(u) !== 'COUNT') {
    if (tierQtyBase && tierQtyBase > 0) {
      const size = formatBaseQty(tierQtyBase, measureOf(u));
      const n = Number(qty) || 0;
      return n === 1 ? size : `${trimNum(n)} × ${size}`;
    }
    return formatQty(qty, u);
  }
  const n = Number(qty) || 0;
  return Number.isInteger(n) ? String(n) : trimNum(n);
}

/**
 * Quantity for a narrow printed column and for detail views: the whole amount with its own unit, no
 * trailing zeros, no thousands separators and nothing rounded away. "1 kg", "500 g", "2.25 kg", "100 ml".
 * Two of a fixed 500 g size are "1 kg"; packs stay a plain count.
 */
export function formatPrintQty(qty: number, unit: unknown, sellType?: unknown, tierQtyBase?: number | null): string {
  const u = normalizeUnit(unit);
  const n = Number(qty) || 0;
  const plain = (v: number) => String(Number(v.toFixed(6)));
  if (String(sellType || '').toUpperCase() !== 'LOOSE' || !u || measureOf(u) === 'COUNT') return plain(n);
  const base = tierQtyBase && tierQtyBase > 0 ? roundBase(tierQtyBase * n) : toBase(n, u);
  const steps: [number, string][] = measureOf(u) === 'WEIGHT' ? [[1_000_000, 'kg'], [1_000, 'g'], [1, 'mg']] : [[1_000, 'L'], [1, 'ml']];
  const [size, name] = steps.find(([s]) => Math.abs(base) >= s) || steps[steps.length - 1];
  return `${plain(base / size)} ${name}`;
}

/** Rate shown on a bill line: "700.00/kg" for loose lines, "15.00/200 g" for fixed ones, plain price otherwise. */
export function lineRateSuffix(unit: unknown, sellType?: unknown, tierQtyBase?: number | null): string {
  const u = normalizeUnit(unit);
  if (String(sellType || '').toUpperCase() !== 'LOOSE' || !u) return '';
  if (tierQtyBase && tierQtyBase > 0 && measureOf(u) !== 'COUNT') return `/${formatBaseQty(tierQtyBase, measureOf(u))}`;
  return `/${unitLabel(u)}`;
}

/** Small caption beside a sold line: "100 g @ ₹700.00/kg" for loose, "× 2 pieces" otherwise. */
export function soldQtyCaption(qty: number, unit: unknown, sellType: unknown, price: number, tierQtyBase?: number | null): string {
  if (String(sellType || '').toUpperCase() === 'LOOSE' && normalizeUnit(unit)) {
    return `${formatLineQty(qty, unit, sellType, tierQtyBase)} @ ₹${(Number(price) || 0).toFixed(2)}${lineRateSuffix(unit, sellType, tierQtyBase)}`;
  }
  const n = Number(qty) || 0;
  return `× ${n} ${n === 1 ? 'piece' : 'pieces'}`;
}

/** Total stock each selling option needs for a cart (base units), keyed by stock item id. */
export function cartRequirements(
  lines: { stock_item_id?: string | null; sell_type?: string | null; unit?: string | null; qty: number; tier_qty_base?: number | null }[],
): Map<string, number> {
  const need = new Map<string, number>();
  for (const l of lines) {
    if (!l.stock_item_id) continue;
    let base: number;
    if (String(l.sell_type).toUpperCase() === 'LOOSE' && l.tier_qty_base && l.tier_qty_base > 0) {
      base = (Number(l.qty) || 0) * l.tier_qty_base;
    } else if (String(l.sell_type).toUpperCase() === 'LOOSE') {
      const u = normalizeUnit(l.unit);
      if (!u) continue;
      base = toBase(Number(l.qty) || 0, u);
    } else {
      base = Number(l.qty) || 0;
    }
    need.set(l.stock_item_id, roundBase((need.get(l.stock_item_id) || 0) + base));
  }
  return need;
}


// ---------------------------------------------------------------------------
// Fixed loose prices: rows the admin types (quantity in the item's unit + its own price).
// ---------------------------------------------------------------------------

/** One quantity + price row as typed in the product form (quantity in the loose item's unit). */
export type PriceRowInput = { qty: string; price: string; imageUrl?: string | null };

/**
 * Checks typed quantity + price rows and turns them into price tiers (quantity in mg / ml).
 * Fully blank rows are skipped; a half-filled, zero, negative or repeated quantity is an error.
 */
export function priceRowsToTiers(rows: PriceRowInput[], unit: Unit): { tiers?: { qty_base: number; price: number; image_url?: string | null }[]; error?: string } {
  const tiers: { qty_base: number; price: number; image_url?: string | null }[] = [];
  const seen = new Set<number>();
  const u = unitLabel(unit);
  for (const [i, r] of rows.entries()) {
    const qRaw = (r.qty || '').trim();
    const pRaw = (r.price || '').trim();
    if (!qRaw && !pRaw) continue;
    const row = `Row ${i + 1}`;
    if (!qRaw) return { error: `${row}: enter the quantity (in ${u}).` };
    if (!pRaw) return { error: `${row}: enter the selling price for ${qRaw} ${u}.` };
    const q = parsePositive(qRaw);
    if (q === null) return { error: `${row}: the quantity must be a number above 0.` };
    const price = parsePositive(pRaw);
    if (price === null) return { error: `${row}: the selling price must be more than ₹0.` };
    if (price > 99999999.99) return { error: `${row}: the selling price is above the ₹99,999,999.99 limit.` };
    const base = toBase(q, unit);
    if (!(base > 0)) return { error: `${row}: the quantity is too small.` };
    if (seen.has(base)) return { error: `${formatBaseQty(base, measureOf(unit))} is entered twice. Each quantity can have only one price.` };
    seen.add(base);
    const tier: { qty_base: number; price: number; image_url?: string | null } = { qty_base: base, price: Math.round(price * 100) / 100 };
    // Only rows from the form carry a photo field; then it is always sent (null removes the photo).
    if (r.imageUrl !== undefined) tier.image_url = r.imageUrl || null;
    tiers.push(tier);
  }
  tiers.sort((a, b) => a.qty_base - b.qty_base);
  return { tiers };
}

/** "₹15.00 / 200 g" for the smallest fixed quantity, "+N more" when there are more. */
export function fixedPriceSummary(tiers: { qtyBase: number; price: number }[], unit: Unit): string {
  if (!tiers.length) return 'No fixed prices';
  const sorted = [...tiers].sort((a, b) => a.qtyBase - b.qtyBase);
  const first = sorted[0];
  const money = `₹${Number(first.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const more = sorted.length > 1 ? ` · ${sorted.length} sizes` : '';
  return `${money} / ${formatBaseQty(first.qtyBase, measureOf(unit))}${more}`;
}
