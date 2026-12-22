// Shop-wide billing and alert preferences, edited in Store Settings.
// Cached in localStorage so billing can read them instantly; the database copy keeps devices in sync.

export type TaxMode = 'inclusive' | 'exclusive'

export interface ShopPrefs {
  /** New bills start as GST invoices. */
  gstDefault: boolean
  /** Exclusive: GST added on top. Inclusive: GST is inside the price. */
  taxMode: TaxMode
  /** Default GST rate (%), split equally into CGST and SGST. */
  gstRate: number
  /** Pop-up when a product reaches its low-stock limit. */
  lowStockAlarm: boolean
  /** Beep until the alarm is acknowledged. */
  alarmSound: boolean
  /** Alert limit (units) for products that have no "Low Stock Alert" number of their own. 0 = they alert only when out of stock. */
  defaultStockLimit: number
}

export const DEFAULT_PREFS: ShopPrefs = {
  gstDefault: false,
  taxMode: 'inclusive',
  gstRate: 5,
  lowStockAlarm: true,
  alarmSound: true,
  defaultStockLimit: 0,
}

export const PREFS_EVENT = 'shop-prefs-changed'
const PREFS_KEY = 'shop-prefs'

const clampRate = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : DEFAULT_PREFS.gstRate)

export const normalizePrefs = (p: Partial<ShopPrefs> | null | undefined): ShopPrefs => ({
  gstDefault: typeof p?.gstDefault === 'boolean' ? p.gstDefault : DEFAULT_PREFS.gstDefault,
  taxMode: p?.taxMode === 'exclusive' ? 'exclusive' : 'inclusive',
  gstRate: clampRate(Number(p?.gstRate ?? DEFAULT_PREFS.gstRate)),
  lowStockAlarm: typeof p?.lowStockAlarm === 'boolean' ? p.lowStockAlarm : DEFAULT_PREFS.lowStockAlarm,
  alarmSound: typeof p?.alarmSound === 'boolean' ? p.alarmSound : DEFAULT_PREFS.alarmSound,
  defaultStockLimit: Math.min(100000, Math.max(0, Math.floor(Number(p?.defaultStockLimit ?? DEFAULT_PREFS.defaultStockLimit)) || 0)),
})

export const getPrefs = (): ShopPrefs => {
  if (typeof window === 'undefined') return DEFAULT_PREFS
  try {
    const raw = window.localStorage.getItem(PREFS_KEY)
    return raw ? normalizePrefs(JSON.parse(raw)) : DEFAULT_PREFS
  } catch {
    return DEFAULT_PREFS
  }
}

/** Saves to this browser and tells any open billing screen to pick the new values up. */
export const savePrefsLocal = (prefs: ShopPrefs) => {
  if (typeof window === 'undefined') return
  const next = normalizePrefs(prefs)
  const changed = JSON.stringify(next) !== JSON.stringify(getPrefs())
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage failures
  }
  if (changed) window.dispatchEvent(new Event(PREFS_EVENT))
}

/** Reads the preference columns of a store_settings row; missing columns fall back to `fallback`. */
export const prefsFromRow = (row: any, fallback: ShopPrefs = getPrefs()): ShopPrefs =>
  normalizePrefs({
    gstDefault: row?.gst_default ?? fallback.gstDefault,
    taxMode: row?.tax_mode ?? fallback.taxMode,
    gstRate: row?.gst_rate != null ? Number(row.gst_rate) : fallback.gstRate,
    lowStockAlarm: row?.low_stock_alarm ?? fallback.lowStockAlarm,
    alarmSound: row?.alarm_sound ?? fallback.alarmSound,
    defaultStockLimit: row?.low_stock_default != null ? Number(row.low_stock_default) : fallback.defaultStockLimit,
  })

/** True when the row actually carries the preference columns (they may not exist yet). */
export const rowHasPrefs = (row: any) => row && ('gst_default' in row || 'tax_mode' in row || 'gst_rate' in row)
