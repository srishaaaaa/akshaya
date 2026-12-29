"use server";

import { isSupabaseConfigured, supabase } from "@/lib/supabase";

const MIGRATION_HINT = "Customer rates need a database update: run supabase_migrations/2026-12-29_customer_rates.sql in Supabase.";

const friendly = (err: any, fallback: string) => {
  const msg = String(err?.message || "");
  if (/customer_rates/.test(msg)) return MIGRATION_HINT;
  return msg || fallback;
};

/** Phones are stored as their last 10 digits so "+91 98765 43210" and "9876543210" match. */
const phoneKey = (phone: string) => (phone || "").replace(/\D/g, "").slice(-10);

export type SaleChannel = "retail" | "wholesale";

export type CustomerRate = {
  id: string;
  sale_channel: SaleChannel;
  phone: string;
  customer_name: string | null;
  product_id: string;
  rate: number;
  updated_at: string | null;
};

const toRate = (r: any): CustomerRate => ({
  id: String(r.id),
  sale_channel: r.sale_channel === "wholesale" ? "wholesale" : "retail",
  phone: String(r.phone || ""),
  customer_name: r.customer_name ?? null,
  product_id: String(r.product_id || ""),
  rate: Number(r.rate) || 0,
  updated_at: r.updated_at ?? r.created_at ?? null,
});

/** Every customer-wise rate (both counters). Empty when the table is not set up yet. */
export async function listCustomerRates(): Promise<CustomerRate[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase.from("customer_rates").select("*").order("updated_at", { ascending: false });
    if (error) return [];
    return (data || []).map(toRate);
  } catch {
    return [];
  }
}

/** Adds or changes one customer's rate for one product on one counter. */
export async function saveCustomerRate(input: {
  saleChannel: SaleChannel;
  phone: string;
  customerName?: string | null;
  productId: string;
  rate: number;
}): Promise<{ success: boolean; rate?: CustomerRate; error?: string }> {
  if (!isSupabaseConfigured) return { success: false, error: "Database not configured" };
  const phone = phoneKey(input.phone);
  if (phone.length !== 10) return { success: false, error: "Enter a valid 10-digit mobile number" };
  if (!input.productId) return { success: false, error: "Pick a product" };
  const rate = Math.round((Number(input.rate) || 0) * 100) / 100;
  if (!(rate > 0)) return { success: false, error: "Enter a rate greater than 0" };
  try {
    const { data, error } = await supabase
      .from("customer_rates")
      .upsert(
        {
          sale_channel: input.saleChannel === "wholesale" ? "wholesale" : "retail",
          phone,
          customer_name: input.customerName?.trim() || null,
          product_id: input.productId,
          rate,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "sale_channel,phone,product_id" },
      )
      .select()
      .single();
    if (error) return { success: false, error: friendly(error, "Could not save the rate") };
    return { success: true, rate: toRate(data) };
  } catch (err) {
    return { success: false, error: friendly(err, "Could not save the rate") };
  }
}

export async function deleteCustomerRate(id: string): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured) return { success: false, error: "Database not configured" };
  try {
    const { error } = await supabase.from("customer_rates").delete().eq("id", id);
    if (error) return { success: false, error: friendly(error, "Could not remove the rate") };
    return { success: true };
  } catch (err) {
    return { success: false, error: friendly(err, "Could not remove the rate") };
  }
}
