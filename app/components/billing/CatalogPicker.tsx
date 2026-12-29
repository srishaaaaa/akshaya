"use client";

import React, { useMemo, useState } from "react";
import { Check, ChevronDown, Minus, Plus, Search, X } from "lucide-react";
import type { PriceTier } from "@/lib/types";
import { formatBaseQty, measureOf, type Unit } from "@/lib/inventory";

/** One billing entry (a product's selling option) as the billing panel lists it. */
export type PickerEntry = {
  id: string;
  baseId?: string;
  name: string; // "Peeled Garlic – Loose", "Whole Garlic – 1 kg Packet"
  variantName?: string;
  productName: string;
  category?: string;
  sellType?: "LOOSE" | "PACKAGED";
  unit?: Unit;
  price?: number;
  priceLabel?: string;
  stockBase?: number; // mg / ml for loose, packs for packaged
  stockLabel?: string;
  pricingMode?: "PER_UNIT" | "FIXED";
  priceTiers?: PriceTier[];
  imageUrl?: string; // this selling option's photo (falls back to the product photo)
  stockItemId?: string; // the selling option (product_stock_items.id) stock comes off
  packType?: string | null; // "Packet", "Bottle" ... for packaged options
  /** The product's GST for a new line (its own rate, else the shop default) and HSN code. */
  gstRate?: number;
  taxMode?: "inclusive" | "exclusive";
  hsnCode?: string | null;
  /** RETAIL / WHOLESALE: which price list `price` / `priceTiers` come from. */
  priceType?: "RETAIL" | "WHOLESALE";
  /** Wholesale list asked for, but this option has no wholesale price (retail shown). */
  wholesaleMissing?: boolean;
};

/** What the cashier ticked: a selling option, the fixed loose size (if any) and how many. */
export type PickedItem = { entry: PickerEntry; tier?: PriceTier; qty: number };

const money = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MAX_QTY = 9999;

/** Small photo of the exact variant; nothing at all when it has none. */
function Thumb({ url }: { url?: string | null }) {
  if (!url) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="h-9 w-9 shrink-0 rounded-lg border border-black/10 bg-white object-cover" />;
}

/** Short price line for a catalog card: the price only, no "/ 100 g" or "/ packet" repeat of the name. */
function cardPrice(e: PickerEntry, tiers: PriceTier[]): string {
  if (tiers.length > 0) {
    const low = Math.min(...tiers.map((t) => Number(t.price) || 0));
    return `${tiers.length > 1 ? "From " : ""}${money(low)} · ${tiers.length} size${tiers.length === 1 ? "" : "s"}`;
  }
  return money(e.price || 0);
}

/** Short stock line: "10 in stock" for packs (the pack type is already in the name), the loose weight for loose. */
function cardStock(e: PickerEntry): string {
  if (e.sellType === "PACKAGED") return `${Math.floor(Number(e.stockBase) || 0)} in stock`;
  return `${(e.stockLabel || "").trim()} in stock`;
}

/** How many of a choice the stock allows (null = no limit known). */
function maxCount(e: PickerEntry, tier?: PriceTier): number | null {
  if (tier) return Math.floor((Number(e.stockBase) || 0) / tier.qtyBase + 1e-9);
  if (e.sellType === "PACKAGED") return Math.floor(Number(e.stockBase) || 0);
  return null;
}

/** Compact [–] [n] [+] quantity counter. The number can also be typed; it never goes below 1 or above stock. */
export function QtyCounter({ value, max, onChange, label }: { value: number; max: number | null; onChange: (n: number) => void; label: string }) {
  const top = Math.max(1, max ?? MAX_QTY);
  const [draft, setDraft] = useState<string | null>(null); // text while the cashier is typing
  const clamp = (n: number) => Math.min(top, Math.max(1, Math.floor(n)));
  const commit = (text: string) => {
    const n = Number(text);
    if (text.trim() !== "" && Number.isFinite(n) && n >= 1) onChange(clamp(n));
    setDraft(null); // empty, 0 or invalid: fall back to the last good quantity
  };
  const btn =
    "flex h-8 w-8 items-center justify-center text-base font-black text-[#002A9A] hover:bg-[#E6EEFD] disabled:cursor-not-allowed disabled:text-black/30 disabled:hover:bg-transparent cursor-pointer";
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="inline-flex shrink-0 items-center overflow-hidden rounded-lg border border-black/15 bg-white"
    >
      <button type="button" aria-label={`Decrease ${label}`} disabled={value <= 1} onClick={() => onChange(clamp(value - 1))} className={btn}>
        <Minus className="h-3.5 w-3.5" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const text = e.target.value.replace(/[^0-9]/g, "");
          setDraft(text);
          const n = Number(text);
          if (text !== "" && n >= 1) onChange(clamp(n)); // update totals as they type
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        className="h-8 w-10 border-x border-black/15 bg-white text-center text-sm font-black text-black focus:bg-[#F3F7FF] focus:outline-none"
      />
      <button type="button" aria-label={`Increase ${label}`} disabled={value >= top} onClick={() => onChange(clamp(value + 1))} className={btn}>
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * Billing → Catalog: tick loose sizes (expand the loose product) and packets (tick directly), set a
 * quantity for each, then add everything to the bill at once. Selections stay while browsing.
 */
export default function CatalogPicker({
  entries,
  categories,
  onAdd,
  onAddToCatalog,
  onClose,
  addLabel = "Add Selected Items to Bill",
  subtitle = "Tick everything the customer is buying, then add it all to the bill.",
  initialPicked,
  limitToStock = true,
  embedded = false,
  selection,
  onSelectionChange,
  lineExtra,
}: {
  /** Shown inside a page (no window, header or footer). */
  embedded?: boolean;
  /** Controlled selection: the caller owns what is ticked (with onSelectionChange). */
  selection?: PickedItem[];
  onSelectionChange?: (picks: PickedItem[]) => void;
  /** Extra controls on a ticked line (e.g. the quotation's rate and amount). */
  lineExtra?: (p: PickedItem) => React.ReactNode;
  addLabel?: string;
  subtitle?: string;
  /** Lines already chosen (e.g. a quotation being edited): shown ticked with their quantities. */
  initialPicked?: PickedItem[];
  /** false = quantities are not capped by stock and out-of-stock items can be ticked (quotations). */
  limitToStock?: boolean;
  entries: PickerEntry[];
  categories: string[];
  onAdd?: (picks: PickedItem[]) => void;
  onAddToCatalog?: (name: string) => void;
  onClose?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [onlyPicked, setOnlyPicked] = useState(false); // inline catalog: show just the ticked items
  // Loose products that already have a ticked size start expanded, so existing lines are visible.
  const [open, setOpen] = useState<Set<string>>(() => new Set([...(selection || initialPicked || [])].filter((p) => p.tier).map((p) => p.entry.id)));
  const pickedKey = (p: PickedItem) => (p.tier ? `${p.entry.id}#${p.tier.id}` : p.entry.id);
  // key -> selection; insertion order = the order lines go on the bill.
  const [internalPicked, setInternalPicked] = useState<Map<string, PickedItem>>(
    () => new Map((initialPicked || []).map((p) => [pickedKey(p), p] as const)),
  );
  const controlled = selection !== undefined;
  const picked = controlled ? new Map(selection.map((p) => [pickedKey(p), p] as const)) : internalPicked;
  const setPicked = (next: Map<string, PickedItem> | ((prev: Map<string, PickedItem>) => Map<string, PickedItem>)) => {
    if (!controlled) return setInternalPicked(next);
    onSelectionChange?.([...(typeof next === "function" ? next(picked) : next).values()]);
  };

  const allList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter(
      (e) =>
        (category === "ALL" || (e.category || "General") === category) &&
        (!q || [e.name, e.productName, e.category].some((f) => (f || "").toLowerCase().includes(q))),
    );
  }, [entries, search, category]);
  const list = onlyPicked
    ? allList.filter((e) => [...picked.keys()].some((k) => k === e.id || k.startsWith(`${e.id}#`)))
    : allList;

  const keyOf = (e: PickerEntry, tier?: PriceTier) => (tier ? `${e.id}#${tier.id}` : e.id);
  const toggle = (e: PickerEntry, tier?: PriceTier) =>
    setPicked((prev) => {
      const next = new Map(prev);
      const k = keyOf(e, tier);
      if (next.has(k)) next.delete(k);
      else next.set(k, { entry: e, tier, qty: 1 });
      return next;
    });
  const setQty = (e: PickerEntry, tier: PriceTier | undefined, qty: number) =>
    setPicked((prev) => {
      const next = new Map(prev);
      const k = keyOf(e, tier);
      next.set(k, { entry: e, tier, qty }); // choosing a quantity also selects the line
      return next;
    });
  const toggleOpen = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const lineName = (p: PickedItem) =>
    p.tier ? `${p.entry.name} – ${formatBaseQty(p.tier.qtyBase, measureOf((p.entry.unit || "kg") as Unit))}` : p.entry.name;
  const linePrice = (p: PickedItem) => (p.tier ? Number(p.tier.price) || 0 : Number(p.entry.price) || 0);
  const weighed = (p: PickedItem) => p.entry.sellType === "LOOSE" && !p.tier; // old per-kg loose: weight typed on the bill
  const selected = [...picked.values()];
  const total = selected.reduce((n, p) => n + (weighed(p) ? 0 : linePrice(p) * p.qty), 0);

  const Tick = ({ on, disabled }: { on: boolean; disabled?: boolean }) => (
    <span
      aria-hidden
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? "border-[#002A9A] bg-[#002A9A] text-white" : disabled ? "border-black/15 bg-black/5" : "border-black/40 bg-white"}`}
    >
      {on && <Check className="h-3 w-3" />}
    </span>
  );

  const searchBar = (
        <div className="grid shrink-0 grid-cols-[1fr_auto] gap-2 border-b border-black/10 px-3 py-2">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-black/65" />
            <input
              autoFocus={!embedded}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search catalog items..."
              className="w-full rounded-lg border border-black/10 bg-white py-2 pl-8 pr-3 text-xs font-semibold text-black focus:border-[#2F6FED] focus:outline-none"
            />
          </label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-black/10 bg-white px-2 py-2 text-xs font-bold text-black focus:border-[#2F6FED] focus:outline-none cursor-pointer"
            aria-label="Category"
          >
            <option value="ALL">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          {embedded && (
            <button
              type="button"
              onClick={() => setOnlyPicked((v) => !v)}
              aria-pressed={onlyPicked}
              className={`col-span-2 justify-self-start rounded-lg border px-3 py-1.5 text-[10px] font-black uppercase tracking-wider cursor-pointer ${onlyPicked ? "border-[#002A9A] bg-[#002A9A] text-white" : "border-black/10 bg-white text-[#001F73] hover:bg-[#E6EEFD]"}`}
            >
              {onlyPicked ? "Show all products" : `Show ticked only (${picked.size})`}
            </button>
          )}
        </div>
  );

  const listEl = (
        <div className={`flex-1 overflow-y-auto overflow-x-hidden divide-y divide-black/5 ${embedded ? "min-h-[10rem]" : "min-h-0 overscroll-contain"}`}>
          {list.length === 0 && (
            <div className="p-6 text-center">
              <p className="text-xs font-semibold text-black/70">{onlyPicked && !search ? "Nothing ticked yet." : <>No items match &quot;{search}&quot;.</>}</p>
              {onAddToCatalog && search.trim() && (
                <button
                  onClick={() => onAddToCatalog(search.trim())}
                  className="mt-2 rounded-lg bg-[#2F6FED]/15 px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[#001F73] hover:bg-[#2F6FED]/25 cursor-pointer"
                >
                  + Add to Catalog
                </button>
              )}
            </div>
          )}
          {list.map((e) => {
            const unit = (e.unit || "kg") as Unit;
            const tiers = e.sellType === "LOOSE" && e.pricingMode === "FIXED" ? [...(e.priceTiers || [])].sort((a, b) => a.qtyBase - b.qtyBase) : [];
            const out = e.sellType ? (Number(e.stockBase) || 0) <= 0 : false;

            // Loose sold in set sizes: expand to tick sizes.
            if (tiers.length > 0) {
              const isOpen = open.has(e.id) || (search.trim() !== "" && list.length <= 3);
              const count = tiers.filter((t) => picked.has(keyOf(e, t))).length;
              return (
                <div key={e.id}>
                  <button
                    type="button"
                    onClick={() => toggleOpen(e.id)}
                    aria-expanded={isOpen}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left cursor-pointer ${isOpen ? "bg-[#F3F7FF]" : "hover:bg-[#F3F7FF]"}`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                    <Thumb url={e.imageUrl} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-black text-black">{e.name}</span>
                        <span className="shrink-0 rounded bg-[#DCFCE7] px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-[#166534]">Loose</span>
                      </span>
                      <span className="block text-[11px] font-bold text-[#002A9A]">
                        {cardPrice(e, tiers)}
                        <span className={`ml-2 font-semibold ${out ? "text-[#DC2626]" : "text-black/65"}`}>{out ? "Out of stock" : cardStock(e)}</span>
                      </span>
                    </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {count > 0 && <span className="rounded-full bg-[#002A9A] px-2 py-0.5 text-[10px] font-black text-white">{count}</span>}
                      <ChevronDown className={`h-4 w-4 text-[#002A9A] transition-transform ${isOpen ? "rotate-180" : ""}`} />
                    </span>
                  </button>
                  {isOpen && (
                    <div className="space-y-1 bg-[#F3F7FF] px-4 pb-3">
                      {tiers.map((t) => {
                        const k = keyOf(e, t);
                        const sel = picked.get(k);
                        const max = limitToStock ? maxCount(e, t) : null;
                        const disabled = (max ?? 1) < 1;
                        const size = formatBaseQty(t.qtyBase, measureOf(unit));
                        return (
                          <div
                            key={k}
                            onClick={() => !disabled && toggle(e, t)}
                            role="checkbox"
                            aria-checked={Boolean(sel)}
                            aria-disabled={disabled}
                            aria-label={`${e.name} ${size}`}
                            className={`flex items-center gap-3 rounded-lg border px-3 py-1.5 ${embedded ? "flex-wrap sm:flex-nowrap " : ""}${disabled ? "cursor-not-allowed border-black/5 bg-white/60 opacity-60" : sel ? "cursor-pointer border-[#002A9A] bg-[#E6EEFD]" : "cursor-pointer border-black/10 bg-white hover:border-[#2F6FED]"}`}
                          >
                            <Tick on={Boolean(sel)} disabled={disabled} />
                            <Thumb url={t.imageUrl} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-black text-black">{size}</span>
                              {disabled && <span className="block text-[10px] font-semibold text-[#DC2626]">Not enough stock</span>}
                            </span>
                            <span className="shrink-0 text-xs font-black text-[#002A9A]">{money(t.price)}</span>
                            {!disabled && <QtyCounter value={sel?.qty ?? 1} max={max} label={`Quantity of ${size}`} onChange={(n) => setQty(e, t, n)} />}
                            {sel && lineExtra?.(sel)}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            // Packets (and other items): tick directly, with a quantity.
            const k = keyOf(e);
            const sel = picked.get(k);
            const looseWeighed = e.sellType === "LOOSE";
            const max = limitToStock ? maxCount(e) : null;
            const disabled = limitToStock && out;
            return (
              <div
                key={e.id}
                onClick={() => !disabled && toggle(e)}
                role="checkbox"
                aria-checked={Boolean(sel)}
                aria-disabled={disabled}
                aria-label={e.name}
                className={`flex items-center gap-3 px-4 py-2.5 ${embedded ? "flex-wrap sm:flex-nowrap " : ""}${disabled ? "cursor-not-allowed opacity-60" : sel ? "cursor-pointer bg-[#E6EEFD]" : "cursor-pointer hover:bg-[#F3F7FF]"}`}
              >
                <Tick on={Boolean(sel)} disabled={disabled} />
                <Thumb url={e.imageUrl} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1.5">
                    <span className="break-words text-sm font-black leading-tight text-black">{e.name}</span>
                    {e.sellType && (
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider ${looseWeighed ? "bg-[#DCFCE7] text-[#166534]" : "bg-[#E6EEFD] text-[#001F73]"}`}>
                        {looseWeighed ? "Loose" : "Pack"}
                      </span>
                    )}
                  </span>
                  <span className="block text-[11px] font-bold text-[#002A9A]">
                    {looseWeighed ? e.priceLabel || money(e.price || 0) : cardPrice(e, [])}
                    {e.sellType && (
                      <span className={`ml-2 font-semibold ${out ? "text-[#DC2626]" : "text-black/65"}`}>{out ? "Out of stock" : cardStock(e)}</span>
                    )}
                  </span>
                  {looseWeighed && <span className="block text-[10px] font-semibold text-black/65">Weight is typed on the bill</span>}
                </span>
                {!disabled && !looseWeighed && <QtyCounter value={sel?.qty ?? 1} max={max} label={`Quantity of ${e.name}`} onChange={(n) => setQty(e, undefined, n)} />}
                {sel && lineExtra?.(sel)}
              </div>
            );
          })}
        </div>
  );

  if (embedded) {
    // Inline in a page (quotation editor): no window, header or footer; the list scrolls inside a fixed height.
    return (
      <div className="flex flex-col overflow-hidden rounded-xl border border-black/10 bg-white" aria-label="Catalog">
        {searchBar}
        {/* A short list that hands the scroll back to the page at its ends (no scroll trap). */}
        <div className="flex max-h-[min(22rem,45dvh)] min-h-[10rem] flex-col">{listEl}</div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[350] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true" aria-label="Catalog">
      {/* Compact window, one column. The space between the search bar and the footer is shared
          3 : 2, products above and selected items below, each with its own scroll. Never a side column. */}
      <div className="flex h-[92dvh] sm:h-[min(80dvh,600px)] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-4 py-2.5">
          <div>
            <h3 className="text-base font-black leading-tight text-black">Catalog</h3>
            <p className="text-[11px] font-semibold text-black/70">{subtitle}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/10 text-black hover:bg-black/5 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        {searchBar}

        <div className="flex min-h-0 flex-[3] basis-0 flex-col">{listEl}</div>

        <div className={`flex min-h-0 flex-[2] basis-0 flex-col ${selected.length === 0 ? "max-sm:flex-none" : ""} border-t-2 border-[#002A9A]/20 bg-[#F3F7FF] px-3 pb-2 pt-2`}>
          <p className="shrink-0 px-1 text-[11px] font-black uppercase tracking-wider text-black">Selected Items: {selected.length}</p>
          {selected.length === 0 && (
            <p className="mt-1.5 flex min-h-0 flex-1 max-sm:py-3 items-center justify-center rounded-lg border border-dashed border-black/15 bg-white text-[11px] font-semibold text-black/65">Ticked items appear here.</p>
          )}
          {selected.length > 0 && (
            <ul className="mt-1.5 min-h-0 flex-1 divide-y divide-black/5 overflow-y-auto overflow-x-hidden overscroll-contain rounded-lg border border-black/10 bg-white" aria-label="Selected items">
              {selected.map((p) => (
                <li key={keyOf(p.entry, p.tier)} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-semibold text-black">
                  <span className="min-w-0">
                    <span className="block truncate font-black">{lineName(p)}</span>
                    <span className="block text-[10px] font-bold text-[#002A9A]">{weighed(p) ? "Weight is typed on the bill" : `${money(linePrice(p))} each`}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {!weighed(p) && (
                      <QtyCounter
                        value={p.qty}
                        max={limitToStock ? maxCount(p.entry, p.tier) : null}
                        label={`Selected quantity of ${lineName(p)}`}
                        onChange={(n) => setQty(p.entry, p.tier, n)}
                      />
                    )}
                    {!weighed(p) && <span className="w-20 text-right font-black tabular-nums">{money(linePrice(p) * p.qty)}</span>}
                    <button
                      type="button"
                      onClick={() => toggle(p.entry, p.tier)}
                      aria-label={`Remove ${lineName(p)}`}
                      className="rounded p-1 text-black/65 hover:bg-[#FEE2E2] hover:text-[#DC2626] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Always visible: total and actions */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-black/10 bg-white px-4 py-2.5">
          <p className="text-xs font-black text-black">
            Total <span className="ml-1 text-sm tabular-nums text-[#002A9A]">{money(total)}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={() => setPicked(new Map())}
              className="rounded-lg border border-black/10 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-wider text-black hover:bg-black/5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Clear Selection
            </button>
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={() => onAdd?.(selected)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#002A9A] px-4 py-2 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#001F73] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> {addLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
