"use client";

import React, { useState } from "react";
import { L } from "@/app/components/i18n/LangToggle";
import type { UiLang } from "@/lib/i18n";
import { flushSync } from "react-dom";
import { Plus, Trash2, Info, ChevronDown, CornerDownLeft } from "lucide-react";
import { GST_PRESETS, fmtRate, parseGstRate, type TaxMode } from "@/lib/gst";
import type { ProductVariant, StockItemInput } from "@/lib/types";
import { uploadsInFlight } from "@/lib/productImages";
import VariantImageField from "@/app/components/inventory/VariantImageField";
import {
  LOOSE_UNITS,
  PACK_SIZE_UNITS,
  PACK_TYPES,
  fixedPriceSummary,
  formatBaseQty,
  fromBase,
  measureOf,
  packLabel,
  parseNonNegative,
  parsePositive,
  priceRowsToTiers,
  toBase,
  unitLabel,
  type Unit,
} from "@/lib/inventory";

// Same look as the rest of the product form.
// Labels reserve two lines and sit on the input, so a label that wraps ("Opening (packs)")
// never pushes its box lower than the others in the row. Every box is the same height.
const pfLabel = "flex min-h-[24px] items-end text-[9px] font-black leading-tight text-black uppercase tracking-wider mb-1.5";
const pfInput =
  "w-full h-10 bg-white border border-black/10 focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/15 rounded-xl px-3 py-2 text-xs font-semibold text-black placeholder:text-black/65 focus:outline-none transition-colors disabled:cursor-not-allowed disabled:bg-black/[0.03] disabled:text-black/65";
const pfHint = "text-[9px] text-black/65 font-semibold mt-1";

/** BOTH only appears for products saved before "Both" was removed; new products pick one. */
/** NONE = a new product whose selling type is not picked yet; BOTH = only products saved before one type was required. */
export type SellMode = "NONE" | "LOOSE" | "PACKAGED" | "BOTH";

export type LooseDraft = {
  key: string;
  id?: string;
  /** Variant name ("Big", "Ooty"). Needed when the product has more than one loose variant. */
  label: string;
  /** This variant's own photo (Storage link). */
  imageUrl: string | null;
  unit: Unit;
  opening: string;
  cost: string;
  price: string;
  alert: string; // in `unit`
  showInBilling: boolean;
  stockBase?: number; // existing option: current stock (read-only here)
  pricingMode: "PER_UNIT" | "FIXED"; // PER_UNIT only on loose items saved before fixed prices became the only option
  priceRows: PriceRow[]; // RETAIL fixed prices: quantity (in `unit`) + its own selling price
  wholesaleRows: PriceRow[]; // WHOLESALE fixed prices, set on their own (may use other quantities)
  wholesalePrice: string; // PER_UNIT (old) loose items only: wholesale price per unit
};

/** One quantity + price row of a loose item (quantity typed in the item's unit). */
export type PriceRow = { key: string; qty: string; price: string; imageUrl: string | null };

export type PackDraft = {
  key: string;
  id?: string;
  size: string;
  unit: Unit;
  packType: string;
  label: string;
  opening: string;
  cost: string;
  price: string;
  wholesale: string; // wholesale price per pack ("" = none)
  alert: string; // packs
  showInBilling: boolean;
  stockBase?: number;
  barcode?: string | null;
  imageUrl: string | null; // this package size's own photo (Storage link)
};

/**
 * GST of the product. choice "" = not set (billing uses the shop default), otherwise the rate.
 * savedRate: a rate saved earlier that is not in the list (e.g. 2.5), kept so editing never loses it.
 */
export type GstDraft = { choice: string; savedRate: string; mode: TaxMode };
/** loose: the first loose variant; extraLoose: more loose variants of the same product (each with its own name, price and stock). */
export type OptionsDraft = { mode: SellMode; loose: LooseDraft; extraLoose: LooseDraft[]; packs: PackDraft[]; gst: GstDraft };

export const emptyGstDraft = (rate: number | null = null, mode: TaxMode = "inclusive"): GstDraft => {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return { choice: "", savedRate: "", mode };
  const choice = String(Number(rate));
  const listed = (GST_PRESETS as readonly number[]).includes(Number(rate));
  return { choice, savedRate: listed ? "" : choice, mode };
};

/** The GST the form will save: null rate = not set (shop default in billing). */
export function draftGst(g: GstDraft): { rate: number | null; mode: TaxMode; error?: string } {
  if (g.choice === "") return { rate: null, mode: g.mode };
  const rate = parseGstRate(g.choice);
  if (rate === null) return { rate: null, mode: g.mode, error: "Pick a GST rate from the list." };
  return { rate, mode: g.mode };
}

export const newKey = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const emptyLoose = (unit: Unit = "kg"): LooseDraft => ({
  key: newKey(),
  label: "",
  imageUrl: null,
  unit,
  opening: "",
  cost: "",
  price: "",
  alert: "",
  showInBilling: true,
  pricingMode: "FIXED",
  priceRows: [emptyPriceRow()],
  wholesaleRows: [emptyPriceRow()],
  wholesalePrice: "",
});
export const emptyPriceRow = (): PriceRow => ({ key: newKey(), qty: "", price: "", imageUrl: null });
export const emptyPack = (): PackDraft => ({
  key: newKey(),
  size: "",
  unit: "g",
  packType: "packet",
  label: "",
  opening: "",
  cost: "",
  price: "",
  wholesale: "",
  alert: "",
  showInBilling: true,
  imageUrl: null,
});
export const emptyOptionsDraft = (gst?: { rate: number | null; mode: TaxMode }): OptionsDraft => ({
  mode: "NONE",
  loose: emptyLoose(),
  extraLoose: [],
  packs: [emptyPack()],
  gst: emptyGstDraft(gst?.rate ?? null, gst?.mode ?? "inclusive"),
});

const str = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? "" : String(Number(n)));

const tierRows = (tiers: { qtyBase: number; price: number; imageUrl?: string | null }[] | undefined, unit: Unit): PriceRow[] => [
  ...[...(tiers || [])]
    .sort((a, b) => a.qtyBase - b.qtyBase)
    .map((t) => ({ key: newKey(), qty: str(Math.round(fromBase(t.qtyBase, unit) * 1000) / 1000), price: str(t.price), imageUrl: t.imageUrl || null })),
  emptyPriceRow(),
];

/** Anything typed for loose stock / for the packs that switching to the other type would throw away. */
const looseTyped = (l: LooseDraft) =>
  Boolean(l.id || l.label.trim() || l.imageUrl || l.opening.trim() || l.cost.trim() || l.price.trim() || l.alert.trim() || l.wholesalePrice.trim()) ||
  [...l.priceRows, ...l.wholesaleRows].some((r) => r.qty.trim() || r.price.trim() || r.imageUrl);
const packsTyped = (packs: PackDraft[]) =>
  packs.some((p) => p.id || p.imageUrl || [p.size, p.label, p.opening, p.cost, p.price, p.wholesale, p.alert].some((v) => v.trim()));

/** Builds the form draft from a product's saved selling options (and its GST, when given). */
export function draftFromVariants(
  variants: ProductVariant[] | undefined,
  tax?: { rate: number | null | undefined; mode: TaxMode | null | undefined },
): OptionsDraft {
  const list = variants || [];
  const looseVs = list.filter((v) => v.sellType === "LOOSE");
  const looseV = looseVs[0];
  const packsV = list.filter((v) => v.sellType !== "LOOSE");
  const mode: SellMode = looseV && packsV.length ? "BOTH" : looseV ? "LOOSE" : "PACKAGED";
  const looseDraftOf = (looseV: ProductVariant): LooseDraft => ({
        key: looseV.id,
        id: looseV.id,
        label: looseV.label || "",
        imageUrl: looseV.imageUrl || null,
        unit: looseV.unit || "kg",
        opening: "",
        cost: str(looseV.cost),
        price: str(looseV.price),
        alert: looseV.lowStockAlert ? str(looseV.lowStockAlert) : "",
        showInBilling: looseV.showInBilling !== false,
        stockBase: looseV.stockBase ?? 0,
        pricingMode: looseV.pricingMode === "FIXED" ? "FIXED" : "PER_UNIT",
        priceRows: tierRows(looseV.priceTiers, (looseV.unit || "kg") as Unit),
        wholesaleRows: tierRows(looseV.wholesaleTiers, (looseV.unit || "kg") as Unit),
        wholesalePrice: looseV.wholesalePrice ? str(looseV.wholesalePrice) : "",
      });
  const loose: LooseDraft = looseV ? looseDraftOf(looseV) : emptyLoose();
  const extraLoose: LooseDraft[] = looseVs.slice(1).map(looseDraftOf);
  const packs: PackDraft[] = packsV.length
    ? packsV.map((v) => ({
        key: v.id,
        id: v.id,
        size: str(v.packSize ?? 1),
        unit: v.unit || "piece",
        packType: (v.packType || "packet").toLowerCase(),
        label: v.label || "",
        opening: "",
        cost: str(v.cost),
        price: str(v.price),
        wholesale: v.wholesalePrice ? str(v.wholesalePrice) : "",
        alert: v.lowStockAlert ? str(v.lowStockAlert) : "",
        showInBilling: v.showInBilling !== false,
        stockBase: v.stockBase ?? 0,
        barcode: v.barcode || null,
        imageUrl: v.imageUrl || null,
      }))
    : [emptyPack()];
  return { mode, loose, extraLoose, packs, gst: emptyGstDraft(tax?.rate ?? null, tax?.mode || "inclusive") };
}

/** Checks the draft and turns it into what the database function takes (base units). */
export function draftToStockItems(draft: OptionsDraft): { items?: StockItemInput[]; error?: string } {
  const items: StockItemInput[] = [];
  const money = (raw: string, what: string, required: boolean): number | string => {
    if (!raw.trim()) return required ? `Enter the ${what}.` : 0;
    const n = parseNonNegative(raw);
    if (n === null) return `The ${what} must be a number of 0 or more.`;
    if (required && n <= 0) return `The ${what} must be more than 0.`;
    if (n > 99999999.99) return `The ${what} is above the ₹99,999,999.99 limit.`;
    return Math.round(n * 100) / 100;
  };

  if (draft.mode === "NONE") return { error: "Choose the selling type: Loose or Packaged." };

  const looseList = draft.mode !== "PACKAGED" ? [draft.loose, ...(draft.extraLoose || [])] : [];
  const multi = looseList.length > 1;
  if (multi) {
    const names = new Set<string>();
    for (const [i, v] of looseList.entries()) {
      const n = v.label.trim();
      if (!n) return { error: `Variant ${i + 1}: enter a variant name (for example Big, Medium, Ooty).` };
      if (/^[\d.,\s]+$/.test(n)) return { error: `Variant "${n}": use a name, not only a number.` };
      if (names.has(n.toLowerCase())) return { error: `Two variants are called "${n}". Give each variant a different name.` };
      names.add(n.toLowerCase());
    }
  }
  for (const [vi, l] of looseList.entries()) {
    const vn = multi ? `${l.label.trim()}: ` : "";
    if (!LOOSE_UNITS.includes(l.unit)) return { error: `${vn}Loose stock is sold by weight or volume: pick mg, g, kg, ml or L.` };
    let price: number | string = 0;
    let tiers: { qty_base: number; price: number }[] | undefined;
    const parsed = priceRowsToTiers(l.priceRows, l.unit);
    if (parsed.error) return { error: `${vn}Loose price · ${parsed.error}` };
    const photoOnly = l.priceRows.findIndex((r) => r.imageUrl && !r.qty.trim() && !r.price.trim());
    if (photoOnly >= 0) return { error: `${vn}Loose price · Row ${photoOnly + 1}: enter the quantity and price for this image, or remove the image.` };
    const parsedW = priceRowsToTiers(l.wholesaleRows || [], l.unit);
    if (parsedW.error) return { error: `Loose wholesale price · ${parsedW.error}` };
    const photoOnlyW = (l.wholesaleRows || []).findIndex((r) => r.imageUrl && !r.qty.trim() && !r.price.trim());
    if (photoOnlyW >= 0) return { error: `Loose wholesale price · Row ${photoOnlyW + 1}: enter the quantity and price for this image, or remove the image.` };
    // An item saved with a per-kg / per-L rate keeps it until fixed prices are entered for it.
    const keepPerUnit = Boolean(l.id) && l.pricingMode === "PER_UNIT" && (parsed.tiers?.length ?? 0) === 0;
    const pricingMode: "PER_UNIT" | "FIXED" = keepPerUnit ? "PER_UNIT" : "FIXED";
    if (pricingMode === "FIXED") {
      tiers = parsed.tiers || [];
      if (tiers.length === 0) return { error: `${vn}Enter at least one quantity and its selling price.` };
      // Kept per unit as well (smallest quantity's rate) for stock value and older screens.
      price = Math.round((tiers[0].price / (tiers[0].qty_base / toBase(1, l.unit))) * 100) / 100;
    } else {
      price = money(l.price, `loose selling price (per ${unitLabel(l.unit)})`, true);
      if (typeof price === "string") return { error: vn + price };
    }
    const cost = money(l.cost, `loose cost price (per ${unitLabel(l.unit)})`, false);
    if (typeof cost === "string") return { error: vn + cost };
    const opening = parseNonNegative(l.opening);
    if (!l.id && opening === null) return { error: `${vn}Opening quantity must be 0 or more.` };
    const alert = parseNonNegative(l.alert);
    if (alert === null) return { error: `${vn}Low-stock alert must be 0 or more.` };
    let wholesalePrice: number | null = null;
    if (pricingMode === "PER_UNIT" && l.wholesalePrice.trim()) {
      const w = money(l.wholesalePrice, `loose wholesale price (per ${unitLabel(l.unit)})`, true);
      if (typeof w === "string") return { error: w };
      wholesalePrice = w;
    }
    items.push({
      id: l.id,
      sell_type: "LOOSE",
      unit: l.unit,
      label: multi ? l.label.trim() : l.label.trim() || null,
      image_url: l.imageUrl || null,
      cost_price: cost,
      selling_price: price,
      low_stock_qty: toBase(alert, l.unit),
      opening_qty: l.id ? undefined : toBase(opening || 0, l.unit),
      show_in_billing: l.showInBilling,
      sort_order: vi,
      pricing_mode: pricingMode,
      price_tiers: tiers,
      wholesale_price: wholesalePrice,
      wholesale_tiers: pricingMode === "FIXED" ? parsedW.tiers || [] : undefined,
    });
  }

  if (draft.mode !== "LOOSE") {
    const seen = new Set<string>();
    const filled = draft.packs.filter((p) => p.id || p.size.trim() || p.price.trim() || p.opening.trim() || p.imageUrl);
    if (filled.length === 0) return { error: "Add at least one package size (for example 100 g Packet)." };
    for (const [i, p] of filled.entries()) {
      const name = p.size.trim() ? packLabel(Number(p.size) || 0, p.unit, p.packType) : `Package ${i + 1}`;
      const size = parsePositive(p.size);
      if (size === null) return { error: `${name}: enter a pack size greater than 0.` };
      if (!PACK_SIZE_UNITS.includes(p.unit)) return { error: `${name}: pick the pack size unit.` };
      const price = money(p.price, `selling price per ${p.packType || "pack"} for ${name}`, true);
      if (typeof price === "string") return { error: price };
      const cost = money(p.cost, `cost price per ${p.packType || "pack"} for ${name}`, false);
      if (typeof cost === "string") return { error: cost };
      let wholesale: number | null = null;
      if ((p.wholesale || "").trim()) {
        const w = money(p.wholesale, `wholesale price per ${p.packType || "pack"} for ${name}`, true);
        if (typeof w === "string") return { error: w };
        wholesale = w;
      }
      const opening = parseNonNegative(p.opening);
      if (!p.id && (opening === null || !Number.isInteger(opening))) return { error: `${name}: opening stock must be a whole number of packs.` };
      const alert = parseNonNegative(p.alert);
      if (alert === null || !Number.isInteger(alert)) return { error: `${name}: low-stock alert must be a whole number of packs.` };
      const dupKey = `${toBase(size, p.unit)}|${measureOf(p.unit)}|${p.packType}|${p.label.trim().toLowerCase()}`;
      if (seen.has(dupKey)) return { error: `${name} is listed twice. Give one of them a different size, pack type or name.` };
      seen.add(dupKey);
      items.push({
        id: p.id,
        sell_type: "PACKAGED",
        unit: p.unit,
        pack_size: size,
        pack_type: p.packType || "packet",
        label: p.label.trim() || null,
        cost_price: cost,
        selling_price: price,
        wholesale_price: wholesale,
        low_stock_qty: alert,
        opening_qty: p.id ? undefined : opening || 0,
        show_in_billing: p.showInBilling,
        sort_order: looseList.length + i + 1,
        image_url: p.imageUrl || null,
      });
    }
  }
  return { items };
}

const Toggle = ({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    title={label}
    onClick={() => onChange(!on)}
    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${on ? "bg-[#002A9A]" : "bg-black/15"}`}
  >
    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
  </button>
);

/**
 * Loose selling prices: one row per quantity the shop sells (1 kg = ₹700, 2 kg = ₹1,300 ...).
 * The admin types only the number; the unit comes from the Measurement Unit. Enter on the price adds the next row.
 */
function PriceRowsEditor({
  l,
  rows: rowsIn,
  setRows,
  kind,
}: {
  l: LooseDraft;
  rows: PriceRow[];
  setRows: (rows: PriceRow[]) => void;
  kind: "retail" | "wholesale";
}) {
  const lu = unitLabel(l.unit);
  const rows = rowsIn.length ? rowsIn : [emptyPriceRow()];
  const setLoose = (patch: { priceRows: PriceRow[] }) => setRows(patch.priceRows);
  const [imgErr, setImgErr] = useState<Record<string, string>>({});
  const setRowImgErr = (key: string, msg: string | null) =>
    setImgErr((prev) => {
      const next = { ...prev };
      if (msg) next[key] = msg;
      else delete next[key];
      return next;
    });
  // Focus moves at once (no delay) so fast typing after Enter never lands in the wrong box.
  const focusCell = (key: string, cell: "qty" | "price") => document.getElementById(`price-row-${kind}-${cell}-${key}`)?.focus();
  const addRowAndFocus = () => {
    const fresh = emptyPriceRow();
    flushSync(() => setLoose({ priceRows: [...rows, fresh] }));
    focusCell(fresh.key, "qty");
  };
  const setRow = (key: string, patch: Partial<PriceRow>) =>
    setLoose({ priceRows: rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const removeRow = (key: string) => {
    const left = rows.filter((r) => r.key !== key);
    setLoose({ priceRows: left.length ? left : [emptyPriceRow()] });
  };
  // Same quantity typed twice (2 kg and 2000 g count as the same), shown on the row before saving.
  const baseOf = (r: PriceRow) => {
    const q = parsePositive(r.qty);
    return q === null ? null : toBase(q, l.unit);
  };
  const dupKeys = new Set<string>();
  rows.forEach((r, i) => {
    const b = baseOf(r);
    if (b !== null && rows.some((o, j) => j < i && baseOf(o) === b)) dupKeys.add(r.key);
  });
  const rowProblem = (r: PriceRow): string | null => {
    const q = r.qty.trim();
    const p = r.price.trim();
    if (!q && !p) return null;
    if (q && parsePositive(q) === null) return "Quantity must be above 0";
    if (p && parsePositive(p) === null) return "Price must be above ₹0";
    if (dupKeys.has(r.key)) return "This quantity is already listed";
    return null;
  };
  const rowLabel = (r: PriceRow, i: number) => {
    const q = parsePositive(r.qty);
    return q === null ? `row ${i + 1}` : `${q} ${lu}`;
  };
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>, r: PriceRow, cell: "qty" | "price") => {
    if (e.key !== "Enter") return;
    e.preventDefault(); // never submit the product form
    if (cell === "qty") {
      focusCell(r.key, "price");
      return;
    }
    if (parsePositive(r.qty) === null || parsePositive(r.price) === null || dupKeys.has(r.key)) return;
    const idx = rows.findIndex((x) => x.key === r.key);
    const next = rows[idx + 1];
    if (next) {
      focusCell(next.key, "qty");
      return;
    }
    addRowAndFocus();
  };

  return (
    <div className="mt-3">
      <div className="overflow-hidden rounded-xl border border-black/10 bg-white">
        <div className="grid grid-cols-[58px_minmax(0,1fr)_3rem_minmax(0,1.3fr)_2rem] items-center gap-2 border-b border-black/10 bg-[#E6EEFD] px-3 py-2 text-[9px] font-black uppercase tracking-wider text-[#001F73]">
          <span>Image</span>
          <span>Quantity</span>
          <span>Unit</span>
          <span>Selling Price</span>
          <span />
        </div>
        <div className="divide-y divide-black/5">
          {rows.map((r, i) => {
            const problem = rowProblem(r);
            return (
              <div key={r.key} className="px-3 py-1.5">
                <div className="grid grid-cols-[58px_minmax(0,1fr)_3rem_minmax(0,1.3fr)_2rem] items-center gap-2">
                  <VariantImageField
                    value={r.imageUrl}
                    label={rowLabel(r, i)}
                    onChange={(url) => setRow(r.key, { imageUrl: url })}
                    onError={(msg) => setRowImgErr(r.key, msg)}
                  />
                  <input
                    id={`price-row-${kind}-qty-${r.key}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    placeholder={l.unit === "kg" || l.unit === "l" ? "1" : "100"}
                    aria-label={`Quantity ${i + 1} in ${lu}`}
                    className={`${pfInput} py-1.5 font-bold ${problem && (dupKeys.has(r.key) || parsePositive(r.qty) === null) && r.qty.trim() ? "border-[#DC2626]" : ""}`}
                    value={r.qty}
                    onWheel={(e) => e.currentTarget.blur()}
                    onKeyDown={(e) => onEnter(e, r, "qty")}
                    onChange={(e) => setRow(r.key, { qty: e.target.value })}
                  />
                  <span className="rounded-lg bg-[#E6EEFD] px-2 py-1.5 text-center text-xs font-black text-[#001F73]">{lu}</span>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-black/65">₹</span>
                    <input
                      id={`price-row-${kind}-price-${r.key}`}
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      placeholder="Enter price"
                      aria-label={`Price for row ${i + 1}`}
                      className={`${pfInput} py-1.5 pl-7 font-bold`}
                      value={r.price}
                      onWheel={(e) => e.currentTarget.blur()}
                      onKeyDown={(e) => onEnter(e, r, "price")}
                      onChange={(e) => setRow(r.key, { price: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(r.key)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FEE2E2] text-[#DC2626] hover:bg-[#FECACA] cursor-pointer"
                    title="Delete this row"
                    aria-label={`Delete row ${i + 1}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {problem && <p className="mt-1 text-[10px] font-bold text-[#DC2626]">{problem}</p>}
                {imgErr[r.key] && <p className="mt-1 text-[10px] font-bold text-[#DC2626]" role="alert">{imgErr[r.key]}</p>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-[10px] font-semibold text-black/70">
          <CornerDownLeft className="h-3 w-3" /> Press Enter after the price to add the next quantity.
        </p>
        <button
          type="button"
          onClick={addRowAndFocus}
          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#2F6FED]/70 bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#001F73] hover:bg-[#E6EEFD] cursor-pointer"
        >
          <Plus className="h-3 w-3" /> Add row
        </button>
      </div>
    </div>
  );
}

/** The two GST settings, the same for Loose and Packaged: the rate, and prices Inclusive / Exclusive. */
function GstConfig({
  gst,
  onChange,
  shopGst,
  lang,
  lbl,
}: {
  gst: GstDraft;
  onChange: (g: GstDraft) => void;
  shopGst: { on: boolean; rate: number; mode: TaxMode };
  lang: UiLang;
  lbl: string;
}) {
  const shopText = shopGst.on ? `${fmtRate(shopGst.rate)} ${shopGst.mode === "exclusive" ? "exclusive" : "inclusive"}` : "No GST";
  return (
    <>
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[230px_270px] lg:grid-cols-[230px_270px_minmax(0,1fr)]">
        <div>
          <label className={lbl}><span><L lang={lang} k="gstRate">GST Rate</L></span></label>
          <select
            aria-label="GST rate"
            className={`${pfInput} font-bold cursor-pointer`}
            value={gst.choice}
            onChange={(e) => onChange({ ...gst, choice: e.target.value })}
          >
            <option value="">Shop default ({shopText})</option>
            {GST_PRESETS.map((r) => (
              <option key={r} value={String(r)}>{r === 0 ? "No GST (0%)" : fmtRate(r)}</option>
            ))}
            {gst.savedRate && <option value={gst.savedRate}>{fmtRate(Number(gst.savedRate))}</option>}
          </select>
        </div>
        <div>
          <label className={lbl}><span><L lang={lang} k="pricesGstMode">Prices Inclusive / Exclusive</L></span></label>
          <div className="grid h-10 grid-cols-2 gap-1 rounded-xl border border-black/10 bg-white p-1" role="radiogroup" aria-label="GST inclusive or exclusive">
            {(["inclusive", "exclusive"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={gst.mode === m}
                disabled={gst.choice === ""}
                onClick={() => onChange({ ...gst, mode: m })}
                className={`rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                  gst.mode === m && gst.choice !== "" ? "bg-[#002A9A] text-white" : "text-black hover:bg-[#E6EEFD]"
                }`}
              >
                {m === "inclusive" ? <L lang={lang} k="inclusive">Inclusive</L> : <L lang={lang} k="exclusive">Exclusive</L>}
              </button>
            ))}
          </div>
        </div>
        <p className="flex min-h-10 items-center text-[10px] font-semibold leading-snug text-black/65 sm:col-span-2 lg:col-span-1">
          {gst.choice === ""
            ? `Not set: billing uses the shop default (${shopText}, Settings → Billing defaults). Pick a rate to save it with this product.`
            : gst.mode === "inclusive"
              ? "Inclusive: the selling prices already contain GST; the bill shows the GST inside them."
              : "Exclusive: GST is added on top of the selling prices on the bill."}
        </p>
      </div>
    </>
  );
}

/** Sections 2 onwards of the product form: how the product is sold, its GST, then pricing and stock per option. */
/** The fields of one loose variant: unit, stock, cost, quantity -> price rows, low-stock alert. */
function LooseFields({
  l,
  setLoose,
  lang,
  lbl,
}: {
  l: LooseDraft;
  setLoose: (patch: Partial<LooseDraft>) => void;
  lang: UiLang;
  lbl: string;
}) {
  const lu = unitLabel(l.unit);
  const [priceOpen, setPriceOpen] = useState(false);
  const priced = (rows: PriceRow[]) =>
    (rows || [])
      .map((r) => ({ qtyBase: toBase(parsePositive(r.qty) ?? 0, l.unit), price: parsePositive(r.price) ?? 0 }))
      .filter((t) => t.qtyBase > 0 && t.price > 0);
  const pricedTiers = priced(l.priceRows);

  // Rows are typed in the unit, so they follow it: 1 kg stays "1" and now reads 1 g. Switching between
  // weight and volume would mislabel prices, so that asks first.
  const changeUnit = (unit: Unit) => {
    const typed = [...l.priceRows, ...(l.wholesaleRows || [])].some((r) => r.qty.trim() !== "" || r.price.trim() !== "");
    if (typed && !window.confirm("Changing the unit changes what each quantity row means (1 kg becomes 1 g). The rows you typed will be cleared. Continue?")) return;
    setLoose({
      unit,
      priceRows: typed ? [emptyPriceRow()] : l.priceRows,
      wholesaleRows: typed ? [emptyPriceRow()] : l.wholesaleRows,
    });
  };

  return (
    <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="max-sm:col-span-2">
              <label className={lbl}><span><L lang={lang} k="measurementUnit">Measurement Unit</L></span></label>
              <select
                className={`${pfInput} font-bold cursor-pointer`}
                value={l.unit}
                disabled={Boolean(l.id)}
                onChange={(e) => changeUnit(e.target.value as Unit)}
              >
                <optgroup label="Weight">
                  <option value="mg">Milligram (mg)</option>
                  <option value="g">Gram (g)</option>
                  <option value="kg">Kilogram (kg)</option>
                </optgroup>
                <optgroup label="Volume">
                  <option value="ml">Millilitre (ml)</option>
                  <option value="l">Litre (L)</option>
                </optgroup>
              </select>
            </div>
            <div>
              <label className={lbl}><span>
                {l.id ? <L lang={lang} k="currentStock">Current Stock</L> : <><L lang={lang} k="openingQuantity">Opening Quantity</L> ({lu})</>}
              </span></label>
              {l.id ? (
                <div className="flex h-10 w-full items-center rounded-xl border border-[#2F6FED]/40 bg-[#E6EEFD] px-3 text-xs font-black text-black">
                  {formatBaseQty(l.stockBase ?? 0, measureOf(l.unit))}
                </div>
              ) : (
                <input type="number" min="0" step="any" placeholder="0" className={`${pfInput} font-bold`} value={l.opening}
                  onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setLoose({ opening: e.target.value })} />
              )}
            </div>
            <div>
              <label className={lbl}><span>{lang === "ta" ? <><L lang={lang} k="costPrice">Cost Price</L> / {lu} (₹)</> : `Cost Price / ${lu} (₹)`}</span></label>
              <input type="number" min="0" step="any" placeholder="0.00" className={pfInput} value={l.cost}
                onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setLoose({ cost: e.target.value })} />
            </div>
            <div>
              <label className={lbl}><span>
                <L lang={lang} k="sellingPrice">Selling Price</L> <span className="text-[#DC2626]">*</span>
              </span></label>
              <button
                type="button"
                onClick={() => setPriceOpen((o) => !o)}
                aria-expanded={priceOpen}
                title={pricedTiers.length ? fixedPriceSummary(pricedTiers, l.unit) : "Set a price for each quantity"}
                className={`${pfInput} flex items-center justify-between gap-1 text-left cursor-pointer ${priceOpen ? "border-[#2F6FED] ring-2 ring-[#2F6FED]/15" : ""}`}
              >
                <span className={`truncate font-bold ${pricedTiers.length ? "text-black" : "text-black/65"}`}>
                  {pricedTiers.length
                    ? `${pricedTiers.length} price${pricedTiers.length === 1 ? "" : "s"}`
                    : l.pricingMode === "PER_UNIT" && l.id
                      ? `₹${l.price || "0"} / ${lu}`
                      : "Set prices"}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#002A9A] transition-transform ${priceOpen ? "rotate-180" : ""}`} />
              </button>
            </div>
            <div>
              <label className={lbl}><span><L lang={lang} k="lowStockAlert">Low Stock</L> ({lu})</span></label>
              <input type="number" min="0" step="any" placeholder="0" className={pfInput} value={l.alert}
                onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setLoose({ alert: e.target.value })} />
            </div>
          </div>

          {/* Selling Price (Fixed): opens under the row when the Selling Price field is clicked.
              Retail and Wholesale each have their own quantity -> price rows. */}
          {priceOpen && (
            <div className="mt-3 rounded-xl border border-[#2F6FED]/40 bg-[#F3F7FF] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={`${pfLabel} mb-0 min-h-0 text-[#001F73]`}>Selling Price · each quantity in {lu}</p>
              </div>
              {l.pricingMode === "PER_UNIT" && l.id && (
                <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#2F6FED]/40 bg-white px-3 py-2 text-[11px] font-semibold text-[#001F73]">
                  <Info className="w-3.5 h-3.5 mt-px shrink-0" />
                  {`This product is still sold at ₹${l.price || "0"} per ${lu} (the old way). Enter quantities and prices below to switch it; until then billing keeps using the old rate.`}
                </p>
              )}
              <PriceRowsEditor key="retail" kind="retail" l={l} rows={l.priceRows} setRows={(priceRows) => setLoose({ priceRows })} />
            </div>
          )}

          <p className={pfHint}>
            {l.id
              ? "Stock changes go through Adjust Stock so every change is logged. The unit is fixed once saved."
              : "Loose stock never gets a barcode."}
          </p>
    </>
  );
}

export default function SellingOptionsEditor({
  draft,
  onChange,
  section,
  isEdit,
  lang = "en",
  shopGst = { on: false, rate: 0, mode: "inclusive" },
}: {
  draft: OptionsDraft;
  onChange: (next: OptionsDraft) => void;
  section: (n: string, title: React.ReactNode, sub?: string) => React.ReactNode;
  isEdit: boolean;
  /** English / தமிழ் for the fixed labels only (Inventory → Add New Product switch). */
  lang?: UiLang;
  /** The shop's billing default, used by products whose GST is not set. */
  shopGst?: { on: boolean; rate: number; mode: TaxMode };
}) {
  const setGst = (gst: GstDraft) => onChange({ ...draft, gst });
    const setPack = (key: string, patch: Partial<PackDraft>) =>
    onChange({ ...draft, packs: draft.packs.map((p) => (p.key === key ? { ...p, ...patch } : p)) });
  const addPack = () => onChange({ ...draft, packs: [...draft.packs, emptyPack()] });
  const [packImgErr, setPackImgErr] = useState<Record<string, string>>({});
  const setPackErr = (key: string, msg: string | null) =>
    setPackImgErr((prev) => {
      const next = { ...prev };
      if (msg) next[key] = msg;
      else delete next[key];
      return next;
    });
  const removePack = (key: string) => onChange({ ...draft, packs: draft.packs.filter((p) => p.key !== key) });

  // One product is Loose or Packaged. Picking one freezes the other box; "Change" releases it on a new product.
  // A saved product keeps its type: the other type is a separate product.
  // Only products saved with both (before that choice was removed) can still drop one of the two.
  const showLoose = draft.mode === "LOOSE" || draft.mode === "BOTH";
  const showPacks = draft.mode === "PACKAGED" || draft.mode === "BOTH";
  const savedType: SellMode | null =
    draft.mode === "LOOSE" && draft.loose.id ? "LOOSE" : draft.mode === "PACKAGED" && draft.packs.some((p) => p.id) ? "PACKAGED" : null;
  const setType = (mode: "NONE" | "LOOSE" | "PACKAGED") => {
    if (mode === draft.mode) return;
    if (uploadsInFlight() > 0) {
      window.alert("An image is still uploading. Change the selling type when it has finished.");
      return;
    }
    const dropped = [
      mode !== "LOOSE" && showLoose && [draft.loose, ...(draft.extraLoose || [])].some(looseTyped) ? "Loose" : "",
      mode !== "PACKAGED" && showPacks && packsTyped(draft.packs) ? "Packaged" : "",
    ].filter(Boolean);
    if (dropped.length && !window.confirm(`Change the selling type? The ${dropped.join(" and ")} details entered in this form will be cleared.`)) return;
    setPackImgErr({});
    onChange({
      ...draft,
      mode,
      loose: mode === "LOOSE" ? draft.loose : emptyLoose(),
      extraLoose: mode === "LOOSE" ? draft.extraLoose || [] : [],
      packs: mode === "PACKAGED" && draft.packs.length ? draft.packs : [emptyPack()],
    });
  };

  // Loose variants: the first loose block plus any extra ones. With two or more, each needs a name.
  const looseList = [draft.loose, ...(draft.extraLoose || [])];
  const hasVariants = looseList.length > 1;
  const setLooseAt = (key: string, patch: Partial<LooseDraft>) =>
    draft.loose.key === key
      ? onChange({ ...draft, loose: { ...draft.loose, ...patch } })
      : onChange({ ...draft, extraLoose: draft.extraLoose.map((v) => (v.key === key ? { ...v, ...patch } : v)) });
  const addLooseVariant = () => onChange({ ...draft, extraLoose: [...(draft.extraLoose || []), emptyLoose(draft.loose.unit)] });
  const removeLoose = (key: string) => {
    const v = looseList.find((x) => x.key === key);
    if (v && (v.stockBase ?? 0) > 0) {
      window.alert(`"${v.label.trim() || "This variant"}" still has stock. Use Adjust Stock to bring it to 0 before removing it.`);
      return;
    }
    if (draft.loose.key === key) {
      const [next, ...rest] = draft.extraLoose;
      if (!next) return;
      onChange({ ...draft, loose: next, extraLoose: rest });
    } else {
      onChange({ ...draft, extraLoose: draft.extraLoose.filter((x) => x.key !== key) });
    }
  };
  const [variantImgErr, setVariantImgErr] = useState<Record<string, string>>({});
  const setVariantErr = (key: string, msg: string | null) =>
    setVariantImgErr((prev) => {
      const next = { ...prev };
      if (msg) next[key] = msg;
      else delete next[key];
      return next;
    });
  // Tamil labels are longer: give every label in a row the same taller space so the boxes stay level.
  const lbl = lang === "ta" ? pfLabel.replace("min-h-[24px]", "min-h-[40px]") : pfLabel;
  return (
    <>
      {/* 2. How it is sold */}
      <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
        {section("2", <L lang={lang} k="sellingType">Selling Type</L>, "Loose by weight / volume, or ready packs")}
        <div className="grid grid-cols-2 gap-2">
          {([
            ["LOOSE", "Loose", "Weighed or measured at the counter", "loose"],
            ["PACKAGED", "Packaged", "Sold as packets / bottles", "packaged"],
          ] as const).map(([mode, title, sub, key]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={draft.mode === mode}
              disabled={(draft.mode === "LOOSE" || draft.mode === "PACKAGED") && draft.mode !== mode}
              onClick={() => setType(mode)}
              className={`rounded-xl border-2 px-3 py-2.5 text-left transition-colors cursor-pointer disabled:cursor-not-allowed disabled:bg-black/5 disabled:opacity-50 disabled:hover:border-black/10 ${
                draft.mode === mode ? "border-[#002A9A] bg-[#E6EEFD]" : "border-black/10 bg-white hover:border-[#2F6FED]"
              }`}
            >
              <p className={`text-[11px] font-black uppercase tracking-wider ${draft.mode === mode ? "text-[#002A9A]" : "text-black"}`}><L lang={lang} k={key}>{title}</L></p>
              <p className="text-[9px] font-semibold text-black/65 leading-snug">{sub}</p>
            </button>
          ))}
        </div>
        {draft.mode === "NONE" && <p className={pfHint}>Choose one to continue.</p>}
        {!savedType && (draft.mode === "LOOSE" || draft.mode === "PACKAGED") && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold text-black/65">
            <span>{draft.mode === "LOOSE" ? "Packaged" : "Loose"} is frozen because {draft.mode === "LOOSE" ? "Loose" : "Packaged"} is selected.</span>
            <button
              type="button"
              onClick={() => setType("NONE")}
              className="rounded-lg border border-[#2F6FED]/70 bg-white px-2.5 py-1 text-[10px] font-black text-[#001F73] hover:bg-[#E6EEFD] transition-colors cursor-pointer"
            >
              Change
            </button>
          </div>
        )}
        {savedType && (
          <p className={`${pfHint} flex items-start gap-1`}>
            <Info className="w-3 h-3 mt-px shrink-0" />
            {`Saved as ${savedType === "LOOSE" ? "Loose" : "Packaged"}. To sell it ${savedType === "LOOSE" ? "in packs" : "loose"} too, add a separate product.`}
          </p>
        )}
        {draft.mode === "BOTH" && (
          <p className={`${pfHint} flex items-start gap-1 text-[#001F73]`}>
            <Info className="w-3 h-3 mt-px shrink-0" />
            This product was saved with loose stock and packs together, which is no longer offered for new products. Both
            parts below keep working. Picking Loose or Packaged removes the other part (only when its stock is 0).
          </p>
        )}
      </section>

      {/* 3. GST: always first, before the loose or packaged details */}
      <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
        {section("3", <L lang={lang} k="gstSettings">GST</L>, "Applies to every price of this product")}
        <GstConfig gst={draft.gst} onChange={setGst} shopGst={shopGst} lang={lang} lbl={lbl} />
      </section>

      {/* 4a. Loose: one block per variant (a product without variants has one, unnamed) */}
      {showLoose && (
      <fieldset aria-label="Loose details" className="min-w-0">
        <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            {section("4", <L lang={lang} k="looseStock">Loose Stock</L>, hasVariants ? "Each variant has its own name, price and stock" : "Weighed or measured at the counter; never gets a barcode")}
            {!hasVariants && (
              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-[9px] font-black uppercase tracking-wider text-black/65">In billing</span>
                <Toggle on={draft.loose.showInBilling} onChange={(v) => setLooseAt(draft.loose.key, { showInBilling: v })} label="Show loose in billing" />
              </div>
            )}
          </div>
          {!hasVariants ? (
            <LooseFields l={draft.loose} setLoose={(patch) => setLooseAt(draft.loose.key, patch)} lang={lang} lbl={lbl} />
          ) : (
            <div className="space-y-2.5">
              {looseList.map((v, i) => (
                <div key={v.key} className="rounded-xl border border-black/5 bg-[#F3F7FF] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-[11px] font-black text-[#001F73]">
                      {v.label.trim() || `Variant ${i + 1}`}
                      {v.id ? <span className="ml-2 text-[10px] font-semibold text-black/60">{formatBaseQty(v.stockBase ?? 0, measureOf(v.unit))} in stock</span> : null}
                    </p>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] font-black uppercase tracking-wider text-black/65">In billing</span>
                      <Toggle on={v.showInBilling} onChange={(on) => setLooseAt(v.key, { showInBilling: on })} label={`Show ${v.label.trim() || "this variant"} in billing`} />
                      <button
                        type="button"
                        onClick={() => removeLoose(v.key)}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-[#FEE2E2] text-[#DC2626] hover:bg-[#FECACA] transition-colors cursor-pointer"
                        title={(v.stockBase ?? 0) > 0 ? "Bring its stock to 0 with Adjust Stock before removing" : "Remove variant"}
                        aria-label="Remove variant"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mb-3 grid grid-cols-[58px_minmax(0,1fr)] gap-3">
                    <div>
                      <label className={lbl}><span><L lang={lang} k="productImage">Image</L></span></label>
                      <div className="flex h-10 items-center">
                        <VariantImageField
                          value={v.imageUrl}
                          label={v.label.trim() || "this variant"}
                          onChange={(url) => setLooseAt(v.key, { imageUrl: url })}
                          onError={(msg) => setVariantErr(v.key, msg)}
                        />
                      </div>
                    </div>
                    <div>
                      <label className={lbl}><span>Variant Name <span className="text-[#DC2626]">*</span></span></label>
                      <input
                        className={`${pfInput} font-bold`}
                        placeholder="e.g., Big, Medium, Small, Ooty"
                        value={v.label}
                        maxLength={40}
                        onChange={(e) => setLooseAt(v.key, { label: e.target.value })}
                      />
                    </div>
                  </div>
                  {variantImgErr[v.key] && <p className="mb-2 text-[10px] font-bold text-[#DC2626]">{variantImgErr[v.key]}</p>}
                  <LooseFields l={v} setLoose={(patch) => setLooseAt(v.key, patch)} lang={lang} lbl={lbl} />
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={addLooseVariant}
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#002A9A]/60 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-wider text-[#002A9A] hover:bg-[#E6EEFD] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {hasVariants ? "Add another variant" : "Add variants (sizes / grades)"}
          </button>
          {!hasVariants && (
            <p className={pfHint}>Sell this product in more than one variant (for example Big / Medium / Small), each with its own price and stock.</p>
          )}
        </section>
      </fieldset>
      )}
      {/* 4b. Packages */}
      {showPacks && (
      <fieldset aria-label="Packaged details" className="min-w-0">
        <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
          {section(draft.mode === "BOTH" ? "5" : "4", <L lang={lang} k="packageSizes">Package Sizes</L>, "Each size is its own sellable item with its own pack count")}
          <div className="space-y-2.5">
            {draft.packs.map((p) => {
              const sizeOk = parsePositive(p.size) !== null;
              return (
                <div key={p.key} className="rounded-xl border border-black/5 bg-[#F3F7FF] p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-[11px] font-black text-[#001F73] max-sm:whitespace-normal">
                      {sizeOk ? packLabel(Number(p.size), p.unit, p.packType) : "New package size"}
                      {p.label.trim() ? ` · ${p.label.trim()}` : ""}
                      {p.barcode ? <span className="ml-2 font-mono text-[10px] text-black/65">{p.barcode}</span> : null}
                    </p>
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] font-black uppercase tracking-wider text-black/65">In billing</span>
                      <Toggle on={p.showInBilling} onChange={(v) => setPack(p.key, { showInBilling: v })} label="Show this pack in billing" />
                      <button
                        type="button"
                        onClick={() => removePack(p.key)}
                        disabled={draft.packs.length <= 1 && draft.mode === "PACKAGED"}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-[#FEE2E2] text-[#DC2626] hover:bg-[#FECACA] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title={(p.stockBase ?? 0) > 0 ? "Bring its stock to 0 with Adjust Stock before removing" : "Remove package size"}
                        aria-label="Remove package size"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {/* First row: what the pack is. Second row: its prices and stock. */}
                  <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-[58px_repeat(3,minmax(0,1fr))]">
                    <div className="col-span-2 sm:col-span-1">
                      <label className={lbl}><span><L lang={lang} k="productImage">Image</L></span></label>
                      <div className="flex h-10 items-center">
                      <VariantImageField
                        value={p.imageUrl}
                        label={sizeOk ? packLabel(Number(p.size), p.unit, p.packType) : "this package size"}
                        onChange={(url) => setPack(p.key, { imageUrl: url })}
                        onError={(msg) => setPackErr(p.key, msg)}
                      />
                      </div>
                    </div>
                    <div>
                      <label className={lbl}><span><L lang={lang} k="packetSize">Size</L> *</span></label>
                      <input type="number" min="0" step="any" placeholder="100" className={`${pfInput} font-bold`} value={p.size}
                        disabled={Boolean(p.id) && (p.stockBase ?? 0) > 0}
                        onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPack(p.key, { size: e.target.value })} />
                    </div>
                    <div>
                      <label className={lbl}><span><L lang={lang} k="unit">Unit</L></span></label>
                      <select className={`${pfInput} cursor-pointer`} value={p.unit}
                        disabled={Boolean(p.id) && (p.stockBase ?? 0) > 0}
                        onChange={(e) => setPack(p.key, { unit: e.target.value as Unit })}>
                        {PACK_SIZE_UNITS.map((u) => (
                          <option key={u} value={u}>{unitLabel(u)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="max-sm:col-span-2">
                      <label className={lbl}><span><L lang={lang} k="packType">Pack Type</L></span></label>
                      <select className={`${pfInput} cursor-pointer`} value={p.packType} onChange={(e) => setPack(p.key, { packType: e.target.value })}>
                        {PACK_TYPES.map((t) => (
                          <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 border-t border-[#2F6FED]/25 pt-3 sm:grid-cols-4">
                    <div className="max-sm:col-span-2">
                      <label className={lbl}><span><L lang={lang} k="costPrice">Cost</L> (₹)</span></label>
                      <input type="number" min="0" step="any" placeholder="0.00" className={pfInput} value={p.cost}
                        onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPack(p.key, { cost: e.target.value })} />
                    </div>
                    <div>
                      <label className={lbl}><span><L lang={lang} k="sellingPrice">Price</L> (₹) *</span></label>
                      <input type="number" min="0" step="any" placeholder="0.00" className={`${pfInput} font-bold`} value={p.price}
                        aria-label="Price per pack"
                        onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPack(p.key, { price: e.target.value })} />
                    </div>
                    <div>
                      <label className={lbl}><span>
                        {p.id ? <><L lang={lang} k="currentStock">Stock</L>{lang === "ta" ? "" : " (packs)"}</> : <L lang={lang} k="openingPacks">Opening (packs)</L>}
                      </span></label>
                      {p.id ? (
                        <div className="flex h-10 w-full items-center rounded-xl border border-[#2F6FED]/40 bg-[#E6EEFD] px-3 text-xs font-black text-black">
                          {Math.round(p.stockBase ?? 0)}
                        </div>
                      ) : (
                        <input type="number" min="0" step="1" placeholder="0" className={`${pfInput} font-bold`} value={p.opening}
                          onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPack(p.key, { opening: e.target.value })} />
                      )}
                    </div>
                    <div>
                      <label className={lbl}><span><L lang={lang} k="lowStockAlert">Low Stock</L></span></label>
                      <input type="number" min="0" step="1" placeholder="0" className={pfInput} value={p.alert}
                        onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPack(p.key, { alert: e.target.value })} />
                    </div>
                  </div>
                  </div>
                  {packImgErr[p.key] && <p className="mt-1.5 text-[10px] font-bold text-[#DC2626]" role="alert">{packImgErr[p.key]}</p>}
                </div>
              );
            })}
          </div>
          <button
            type="button"
            onClick={addPack}
            className="mt-3 px-4 py-2.5 border border-dashed border-[#2F6FED]/70 bg-white hover:bg-[#E6EEFD] rounded-xl text-[10px] font-black uppercase tracking-wider text-[#001F73] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Package Size
          </button>
          <p className={`${pfHint} flex items-start gap-1`}>
            <Info className="w-3 h-3 mt-px shrink-0" />
            {isEdit
              ? "Pack counts change through Adjust Stock (supplier delivery, returns). Barcodes are made from Inventory → Barcode."
              : "No barcode is made automatically. After saving, create one when you need it from Inventory → Barcode. Packs without a barcode are still billed by search."}
          </p>
        </section>
      </fieldset>
      )}
    </>
  );
}
