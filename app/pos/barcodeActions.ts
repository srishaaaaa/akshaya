"use server";

import { isSupabaseConfigured, supabase } from "@/lib/supabase";

const norm = (code: string | null | undefined) => (code ?? "").trim().toUpperCase();

export type ScannedProduct = {
  product_id: string;
  product_name: string;
  description: string | null;
  price: number;
  stock: number;
  barcode: string;
  category: string | null;
};

/** Finds the active product for a scanned code (barcode first, then SKU). */
export async function lookupBarcode(code: string): Promise<ScannedProduct | null> {
  const clean = norm(code);
  if (!clean || !isSupabaseConfigured) return null;
  try {
    for (const column of ["barcode", "sku"]) {
      const { data } = await supabase
        .from("products")
        .select("*")
        .eq("is_active", true)
        .ilike(column, clean)
        .limit(1);
      const p = data?.[0];
      if (p) {
        return {
          product_id: String(p.id),
          product_name: String(p.name || ""),
          description: p.description || null,
          price: Number(p.price || p.offer_price || 0),
          stock: Number(p.stock_quantity ?? p.stock ?? 0),
          barcode: clean,
          category: p.category || null,
        };
      }
    }

    // A size / colour with its own code: billed as "Product (Variant)" at the variant's price.
    const { data: withVariants } = await supabase
      .from("products")
      .select("*")
      .eq("is_active", true)
      .not("variants", "is", null);
    for (const p of withVariants ?? []) {
      let list: any = p.variants;
      if (typeof list === "string") {
        try { list = JSON.parse(list); } catch { list = []; }
      }
      if (!Array.isArray(list)) continue;
      const v = list.find((x: any) => norm(x?.barcode) === clean);
      if (v) {
        return {
          product_id: String(p.id),
          product_name: `${String(p.name || "")} (${String(v.name || "").trim()})`,
          description: p.description || null,
          price: Number(v.price ?? p.price ?? p.offer_price ?? 0),
          stock: Math.max(0, Math.floor(Number(v.stock) || 0)),
          barcode: clean,
          category: p.category || null,
        };
      }
    }
    return null;
  } catch (err) {
    console.error("[lookupBarcode] failed:", err);
    return null;
  }
}

/**
 * Saves each item's barcode on its product. With `addStock`, stock goes up by
 * that many units and a RESTOCK line is written to the stock history.
 */
export async function assignBarcodes(
  items: { productId: string; variantId?: string | null; barcode: string; addStock: number; labels: number }[],
): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured) return { success: false, error: "Database not connected" };
  try {
    for (const item of items) {
      const code = norm(item.barcode);
      if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
        throw new Error(`"${item.barcode}" is not a valid item code (4-32 letters, numbers, - or _).`);
      }

      if (item.variantId) {
        await assignVariantBarcode(item.productId, item.variantId, code, item.addStock, item.labels);
        continue;
      }

      const { data: clash } = await supabase
        .from("products")
        .select("id, name")
        .ilike("barcode", code)
        .neq("id", item.productId)
        .limit(1);
      if (clash && clash.length > 0) {
        throw new Error(`Item code ${code} is already used by "${clash[0].name}".`);
      }

      const { data: prod, error: readErr } = await supabase
        .from("products")
        .select("stock_quantity, stock")
        .eq("id", item.productId)
        .single();
      if (readErr) throw readErr;

      const before = Number(prod?.stock_quantity ?? prod?.stock ?? 0);
      const add = Math.max(0, Math.floor(item.addStock || 0));
      const update: Record<string, unknown> = { barcode: code };
      if (add > 0) {
        update.stock_quantity = before + add;
        update.stock = before + add;
      }
      const { error: upErr } = await supabase.from("products").update(update).eq("id", item.productId);
      if (upErr) throw upErr;

      if (add > 0) {
        await supabase.from("inventory_logs").insert({
          product_id: item.productId,
          old_quantity: before,
          new_quantity: before + add,
          adjustment: add,
          reason: `RESTOCK: Received via Barcode Generator (${item.labels} labels)`,
          reference_id: code,
        });
      }
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to save barcodes" };
  }
}

/**
 * Saves a code on one size / colour of a product (inside the product's variants list). With
 * `addStock`, that variant's stock and the product total go up and a RESTOCK line is logged.
 */
async function assignVariantBarcode(productId: string, variantId: string, code: string, addStock: number, labels: number) {
  const { data: clash } = await supabase.from("products").select("id, name").ilike("barcode", code).limit(1);
  if (clash && clash.length > 0) {
    throw new Error(`Item code ${code} is already used by "${clash[0].name}".`);
  }

  const { data: prod, error: readErr } = await supabase
    .from("products")
    .select("name, variants, stock_quantity, stock")
    .eq("id", productId)
    .single();
  if (readErr) throw readErr;

  let list: any[] = (prod as any)?.variants ?? [];
  if (typeof list === "string") {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) list = [];
  const idx = list.findIndex((v: any) => String(v?.id) === variantId);
  if (idx < 0) throw new Error("That size / colour no longer exists on the product.");
  const other = list.find((v: any, i: number) => i !== idx && norm(v?.barcode) === code);
  if (other) throw new Error(`Item code ${code} is already used by "${(prod as any).name} (${other.name})".`);

  const add = Math.max(0, Math.floor(addStock || 0));
  const v = list[idx];
  const vBefore = Math.max(0, Math.floor(Number(v.stock) || 0));
  list = list.map((x: any, i: number) => (i === idx ? { ...x, barcode: code, stock: vBefore + add } : x));

  const update: Record<string, unknown> = { variants: list };
  const before = Number((prod as any)?.stock_quantity ?? (prod as any)?.stock ?? 0);
  if (add > 0) {
    update.stock_quantity = before + add;
    update.stock = before + add;
  }
  const { error: upErr } = await supabase.from("products").update(update).eq("id", productId);
  if (upErr) throw upErr;

  if (add > 0) {
    await supabase.from("inventory_logs").insert({
      product_id: productId,
      old_quantity: vBefore,
      new_quantity: vBefore + add,
      adjustment: add,
      reason: `RESTOCK: [${v.name}] Received via Barcode Generator (${labels} labels)`,
      reference_id: code,
    });
  }
}
