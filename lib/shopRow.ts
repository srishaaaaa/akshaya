import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { cleanShopRow } from "@/lib/brand";

export type Counter = "retail" | "wholesale";

const PROFILE_COLUMNS = [
  "name", "owner_name", "business_type", "phone", "shop_contact", "email", "address", "instagram_id",
  "logo_url", "card_color", "upi_id", "upi_payee_name", "gpay_number", "upi_message",
] as const;

/**
 * Shop details for public pages (coupon, pay). Row 1 is Retail, row 2 is Wholesale;
 * a blank Wholesale field falls back to the Retail value. Old shop details are replaced with the new defaults.
 */
export async function loadShopRow(counter: Counter): Promise<Record<string, any> | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.from("store_settings").select("*").in("id", [1, 2]);
    const rows = data || [];
    const base = rows.find((r: any) => Number(r.id) === 1) || null;
    let row: Record<string, any> | null = base ? { ...base } : null;
    if (counter === "wholesale") {
      const own = rows.find((r: any) => Number(r.id) === 2);
      row = { ...(base || {}) };
      for (const col of PROFILE_COLUMNS) {
        const v = own?.[col];
        if (row && v !== null && v !== undefined && String(v).trim() !== "") row[col] = v;
      }
    }
    return row ? cleanShopRow(row).row : null;
  } catch {
    return null;
  }
}
