/** Retail and wholesale prices of a selling option, as Inventory and the barcode scanner read them. Pure. */
import type { PriceTier, ProductVariant } from './types';
import type { SaleType } from './gst';
import { toBase, type Unit } from './inventory';

export const NOT_CONFIGURED = 'Not configured';

const configured = (n: unknown): number | null => (Number(n) > 0 ? Number(n) : null);

/** The option's own price in one list (per pack, or per kg / L); null when that list has none. */
export const optionPriceIn = (v: Pick<ProductVariant, 'price' | 'wholesalePrice'>, st: SaleType): number | null =>
  configured(st === 'WHOLESALE' ? v.wholesalePrice : v.price);

/** Sold loose in set sizes (1 kg, 2 kg ...), each size with its own price. */
export const hasFixedSizes = (v: ProductVariant): boolean =>
  v.sellType === 'LOOSE' && v.pricingMode === 'FIXED' && Boolean(v.priceTiers?.length || v.wholesaleTiers?.length);

export const tiersIn = (v: ProductVariant, st: SaleType): PriceTier[] =>
  (st === 'WHOLESALE' ? v.wholesaleTiers : v.priceTiers) || [];

/** The loose sizes entered under one selling type, smallest first. Retail and wholesale sizes are separate lists. */
export const looseSizesIn = (v: ProductVariant, st: SaleType): PriceTier[] =>
  [...tiersIn(v, st)].sort((a, b) => a.qtyBase - b.qtyBase);

/**
 * Selling price of one unit of the option's stock (one pack, or one kg / L) in one list; null when that list has none.
 * Loose stock sold in set sizes counts at the rate of its smallest size.
 */
export function stockPriceIn(v: ProductVariant, st: SaleType): number | null {
  if (!hasFixedSizes(v)) return optionPriceIn(v, st);
  const smallest = looseSizesIn(v, st)[0];
  if (!smallest || !(smallest.qtyBase > 0)) return null;
  return configured((smallest.price * toBase(1, (v.unit || 'kg') as Unit)) / smallest.qtyBase);
}

/** The price lists a scanned pack can be sold from: both = ask, one = use it, none = no price is set. */
export function scanSaleTypes(p: { retail_price: number | null; wholesale_price: number | null }): SaleType[] {
  const types: SaleType[] = [];
  if (configured(p.retail_price)) types.push('RETAIL');
  if (configured(p.wholesale_price)) types.push('WHOLESALE');
  return types;
}
