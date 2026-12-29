import { isSupabaseConfigured, supabase } from '../supabase'
import { couponDiscountOn, couponProblem } from '../coupons'


export type AppliedCoupon = {
  code: string
  percentage: number
  discount: number
  minOrder: number
}

const missingFunction = (e: { code?: string; message?: string } | null) =>
  e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist/i.test(String(e.message || '')))

/**
 * Checks a coupon against its own settings (active, expiry in India time, usage limit, "sent only"
 * numbers, minimum order). Read-only: it never counts a use. The database checks again when the
 * bill is saved, and that is where the use is counted, once.
 */
export async function validateCoupon(
  rawCode: string,
  subtotal: number,
  customerPhone?: string,
): Promise<{ data: AppliedCoupon | null; error: string | null }> {
  const code = rawCode.trim().toUpperCase()
  if (!code) return { data: null, error: 'Choose or type a coupon code.' }

  if (!isSupabaseConfigured) {
    return { data: null, error: 'Coupon validation requires a live database connection' }
  }

  try {
    // Preferred: the database's own check (same function the sale uses).
    const { data: res, error: rpcErr } = await supabase.rpc('rnr_coupon_check', {
      p_code: code,
      p_subtotal: Number(subtotal) || 0,
      p_phone: customerPhone || null,
    })
    if (!rpcErr && res) {
      const r = res as { ok?: boolean; error?: string; code?: string; percentage?: number; discount?: number; min_order_value?: number }
      if (!r.ok) return { data: null, error: String(r.error || 'This coupon cannot be used.') }
      return {
        data: { code: String(r.code), percentage: Number(r.percentage), discount: Number(r.discount), minOrder: Number(r.min_order_value) || 0 },
        error: null,
      }
    }
    if (rpcErr && !missingFunction(rpcErr)) throw rpcErr

    // Database not updated yet: same rules, checked here.
    const { data: rows, error: dbErr } = await supabase.from('coupons').select('*').ilike('code', code).limit(1)
    if (dbErr) throw dbErr
    const c = rows?.[0]
    const problem = couponProblem(c || null, subtotal, customerPhone)
    if (problem) return { data: null, error: problem }
    return {
      data: { code: String(c.code), percentage: Number(c.percentage), discount: couponDiscountOn(subtotal, Number(c.percentage)), minOrder: Number(c.min_order_value) || 0 },
      error: null,
    }
  } catch {
    return { data: null, error: 'Failed to validate coupon. Try again.' }
  }
}
