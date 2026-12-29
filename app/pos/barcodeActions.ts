"use server";

import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { friendlyStockError, stockItemToVariant } from "@/lib/dbStore";
import type { SellType } from "@/lib/inventory";
import { optionPriceIn } from "@/lib/salePrices";
import { currentRole } from "@/lib/session";

const norm = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();

export type ScannedProduct = {
  product_id: string;
  product_name: string;
  /** The product and the package size on their own, for the Retail / Wholesale question. */
  base_name: string;
  variant_name: string | null;
  description: string | null;
  /** The saved price in each list; null = none is set. */
  retail_price: number | null;
  wholesale_price: number | null;
  stock: number;
  barcode: string;
  category: string | null;
  /** The exact selling option (package size) the code belongs to. */
  stock_item_id?: string | null;
  sell_type?: SellType | null;
  unit?: string | null;
};

/**
 * Finds the selling option for a scanned code. Barcodes live on packaged options only
 * (loose goods never carry one), so a scan always identifies one exact package size.
 */
export async function lookupBarcode(code: string): Promise<ScannedProduct | null> {
  const clean = norm(code);
  if (!clean || !isSupabaseConfigured) return null;
  try {
    const { data: hits, error } = await supabase
      .from("product_stock_items")
      .select("*, products!inner(id, name, description, category, is_active)")
      .eq("is_active", true)
      .eq("sell_type", "PACKAGED")
      .ilike("barcode", clean)
      .limit(1);
    if (!error) {
      const row: any = hits?.[0];
      if (!row || row.products?.is_active === false) return null;
      const v = stockItemToVariant(row);
      return {
        product_id: String(row.product_id),
        product_name: `${String(row.products?.name || "")} – ${v.name}`,
        base_name: String(row.products?.name || ""),
        variant_name: v.name,
        description: row.products?.description || null,
        retail_price: optionPriceIn(v, "RETAIL"),
        wholesale_price: optionPriceIn(v, "WHOLESALE"),
        stock: v.stock,
        barcode: clean,
        category: row.products?.category || null,
        stock_item_id: v.id,
        sell_type: "PACKAGED",
        unit: (v.packType || "pack").toLowerCase(),
      };
    }

    // Database not updated yet: the older product-level lookup.
    const { data } = await supabase.from("products").select("*").eq("is_active", true).ilike("barcode", clean).limit(1);
    const p = data?.[0];
    return p
      ? {
          product_id: String(p.id),
          product_name: String(p.name || ""),
          base_name: String(p.name || ""),
          variant_name: null,
          description: p.description || null,
          retail_price: Number(p.price || p.offer_price || 0) || null,
          wholesale_price: null,
          stock: Number(p.stock_quantity ?? p.stock ?? 0),
          barcode: clean,
          category: p.category || null,
        }
      : null;
  } catch (err) {
    console.error("[lookupBarcode] failed:", err);
    return null;
  }
}

/** One package size that can get a barcode label. `id` is "productId::variantId". */
export type BarcodeProduct = {
  id: string;
  name: string;
  /** Retail price of this pack. */
  price: number;
  /** Wholesale price of this pack; null when none is set. */
  wholesalePrice: number | null;
  cost_price?: number;
  barcode?: string;
  stock_quantity: number;
  category?: string;
  productId: string;
  productName: string;
  variantId: string;
  variantName: string;
};

export type BarcodeProductList = {
  products: BarcodeProduct[];
  /** Names left out because they are only sold loose, and those never saved with a selling type. */
  loose: string[];
  unsaved: string[];
  error?: string;
};

/**
 * The Barcode Generator's products: every active package size in Inventory, with its own prices, stock
 * and barcode. Loose stock never gets a barcode, so loose-only products come back by name only.
 */
export async function fetchBarcodeProducts(): Promise<BarcodeProductList> {
  const none = { products: [], loose: [], unsaved: [] };
  const role = await currentRole();
  if (role !== "admin" && role !== "staff") return { ...none, error: "Please log out and log in again to load the products." };
  if (!isSupabaseConfigured) return { ...none, error: "Database not connected." };
  const { data, error } = await supabase
    .from("products")
    .select("id, name, category, item_type, product_stock_items(*)")
    .eq("is_active", true)
    .order("name", { ascending: true });
  if (error) {
    console.error("[fetchBarcodeProducts] failed:", error);
    return { ...none, error: friendlyStockError(error) };
  }
  const out: BarcodeProductList = { ...none, products: [], loose: [], unsaved: [] };
  for (const p of (data || []) as any[]) {
    const options = (p.product_stock_items || [])
      .filter((r: any) => r.is_active !== false)
      .sort((a: any, b: any) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
      .map(stockItemToVariant);
    const packs = options.filter((v: { sellType?: string }) => v.sellType === "PACKAGED");
    if (!packs.length) {
      if (options.length) out.loose.push(String(p.name || ""));
      else if (String(p.item_type || "").toLowerCase() !== "service") out.unsaved.push(String(p.name || ""));
      continue;
    }
    for (const v of packs) {
      out.products.push({
        id: `${p.id}::${v.id}`,
        name: `${p.name} – ${v.name}`,
        price: Number(v.price) || 0,
        wholesalePrice: v.wholesalePrice ?? null,
        cost_price: v.cost,
        barcode: v.barcode || undefined,
        stock_quantity: v.stock,
        category: p.category || undefined,
        productId: String(p.id),
        productName: String(p.name || ""),
        variantId: v.id,
        variantName: v.name,
      });
    }
  }
  return out;
}

/**
 * Saves each item's barcode on its exact package size (an explicit admin action from the
 * Barcode screen - never automatic). Loose options are refused. With `addStock`, that many
 * packs are received into stock and logged as a supplier receipt.
 */
export async function assignBarcodes(
  items: { productId: string; variantId?: string | null; barcode: string; addStock: number; labels: number }[],
  actor?: string | null,
): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured) return { success: false, error: "Database not connected" };
  try {
    const codes = items.map((i) => norm(i.barcode));
    if (new Set(codes).size !== codes.length) {
      throw new Error("Two items in the list have the same code. Each package size needs its own barcode.");
    }
    for (const item of items) {
      const code = norm(item.barcode);
      if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
        throw new Error(`"${item.barcode}" is not a valid item code (4-32 letters, numbers, - or _).`);
      }
      if (!item.variantId) {
        throw new Error("Pick a package size: barcodes belong to one exact pack, not to the whole product.");
      }
      const { error } = await supabase.rpc("rnr_assign_barcode", { p_item_id: item.variantId, p_barcode: code });
      if (error) throw new Error(friendlyStockError(error));

      const add = Math.max(0, Math.floor(item.addStock || 0));
      if (add > 0) {
        const { error: stockErr } = await supabase.rpc("rnr_adjust_stock", {
          p_item_id: item.variantId,
          p_type: "PURCHASE",
          p_qty: add,
          p_reference: code,
          p_notes: `Received via Barcode Generator (${item.labels} labels)`,
          p_actor: actor || null,
          p_key: null,
        });
        if (stockErr) throw new Error(friendlyStockError(stockErr));
      }
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to save barcodes" };
  }
}
