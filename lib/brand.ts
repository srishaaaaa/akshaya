/**
 * Shop / company profile used everywhere the app shows shop details
 * (navbar, footer, invoice header, PDF, thermal receipt, admin shell...).
 *
 * Single source of truth dynamically synced with Store Settings.
 */

// Akshaya cache keys. Any profile cached by an earlier app in this browser is dropped.
const PROFILE_CACHE_KEY = 'akshaya-shop-profile-v3'
const LEGACY_CACHE_KEYS = [
  'shop-profile', 'shop-logo-data', 'shop-card-color', 'smtrendz-shop-profile-v2', 'smtrendz-shop-logo-data',
  'shop-profile:wholesale', 'shop-logo-data:wholesale', 'shop-card-color:wholesale', 'akshaya_sale_channel',
]

/** Links shared with customers on WhatsApp invoices (exact links from the shop owner). */
export const GOOGLE_REVIEW_LINK = ''
export const INSTAGRAM_PROFILE_LINK = 'https://www.instagram.com/akshayaproducts'
const LOGO_DATA_CACHE_KEY = 'akshaya-shop-logo-data'

/** Akshaya Products' GSTIN, printed on every invoice. */
export const BRAND_GSTIN = '33BRUPG0021R1ZK'

export interface ShopProfile {
  name: string
  ownerName: string
  businessType: string
  phone: string
  shopContact: string
  email: string
  address: string
  instagramId: string
  logoUrl: string
  /** UPI ID (VPA) that QR codes and payment links pay to, e.g. shopname@okaxis */
  upiId: string
  /** Name shown in the customer's UPI app; blank = shop name */
  upiPayeeName: string
  /** Number customers can pay on GPay directly */
  gpayNumber: string
  /** WhatsApp message for UPI payment requests */
  upiMessage: string
}

export const DEFAULT_UPI_MESSAGE = `Hi {name}, thank you for shopping at {shop}! 🌸

Your bill amount is *₹{amount}*.

Tap to pay by UPI:
{link}

UPI ID: {upi}
GPay number: {gpay}

Please share the payment screenshot once done. 🙏`

/** Fallback used before settings load. */
export const DEFAULT_SHOP_PROFILE: ShopProfile = {
  name: 'Akshaya Products',
  ownerName: 'Gouthaman R S',
  businessType: 'Suppliers of Garlic',
  phone: '90032 81076',
  shopContact: '80720 19838',
  email: 'akshayaproducts14@gmail.com',
  address: '20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086',
  instagramId: 'akshayaproducts',
  logoUrl: '/logo.png',
  upiId: '',
  upiPayeeName: 'Akshaya Products',
  gpayNumber: '90032 81076',
  upiMessage: DEFAULT_UPI_MESSAGE,
}

export const DEFAULT_LOGO = '/logo.png'

export const DEFAULT_INVOICE_TERMS: string[] = ["Goods once sold cannot be taken back."];

// -- Old shop details -----------------------------------------------------
/** Details left over from apps this one was built from. They are replaced by Akshaya's own. */
const OLD_TEXT = /rnr\s*trading|rnrtrading|rnrherbs|deepak\s*kumar|evening\s*bazaar|park\s*town|herbal,\s*spices|sree\s*mahalakshmi|mr\.?\s*black|mrblack|men'?s\s*wear|hariharan|asokapuram|coimbatore|hm\s*boutique/i
const OLD_PHONES = ['9884979293', '6381267329']
const isOld = (v: unknown) => {
  if (typeof v !== 'string' || !v) return false
  const digits = v.replace(/\D/g, '')
  return OLD_TEXT.test(v) || OLD_PHONES.some((p) => digits.endsWith(p))
}
/** Keeps a saved value unless it is an old shop's detail. */
const fresh = <T,>(v: T): T | '' => (isOld(v) ? '' : v)
const PROFILE_COLUMNS: [string, keyof ShopProfile][] = [
  ['name', 'name'], ['owner_name', 'ownerName'], ['business_type', 'businessType'], ['phone', 'phone'],
  ['shop_contact', 'shopContact'], ['email', 'email'], ['address', 'address'], ['instagram_id', 'instagramId'],
  ['upi_payee_name', 'upiPayeeName'], ['gpay_number', 'gpayNumber'],
]
/**
 * Replaces old shop details in a store_settings row with Akshaya's.
 * Returns the cleaned row and the columns that changed (so the fix can be saved back).
 */
export function cleanShopRow(row: Record<string, any>): { row: Record<string, any>; changes: Record<string, any> } {
  const out = { ...row }
  const changes: Record<string, any> = {}
  const anyOld = PROFILE_COLUMNS.some(([col]) => isOld(row?.[col]))
  for (const [col, key] of PROFILE_COLUMNS) {
    if (isOld(row?.[col]) || (anyOld && (row?.[col] === null || row?.[col] === undefined || row?.[col] === ''))) {
      out[col] = DEFAULT_SHOP_PROFILE[key]
      changes[col] = DEFAULT_SHOP_PROFILE[key]
    }
  }
  if (anyOld && row?.upi_id) {
    out.upi_id = ''
    changes.upi_id = ''
  }
  if (isOld(row?.upi_message)) {
    out.upi_message = DEFAULT_UPI_MESSAGE
    changes.upi_message = DEFAULT_UPI_MESSAGE
  }
  return { row: out, changes }
}

const readCachedProfile = (): ShopProfile => {
  if (typeof window === 'undefined') return DEFAULT_SHOP_PROFILE
  try {
    // Drop caches written by the original app so its name/logo/colour can never flash back.
    LEGACY_CACHE_KEYS.forEach((k) => window.localStorage.removeItem(k))
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY)
    if (!raw) return DEFAULT_SHOP_PROFILE
    const parsed = JSON.parse(raw) as Partial<ShopProfile>
    return profileFromSettings(parsed)
  } catch {
    return DEFAULT_SHOP_PROFILE
  }
}

/** Digits-only form for tel: and WhatsApp links, defaulting to the +91 country code. */
export const toE164 = (display: string): string => {
  const digits = (display || '').replace(/\D/g, '')
  if (!digits) return ''
  if (digits.length === 10) return `91${digits}`
  return digits
}

export const toInstagramHandle = (value: string) => (value || '').trim().replace(/^@+/, '')
export const toInstagramLink = (value: string) => {
  const handle = toInstagramHandle(value)
  if (!handle) return '#'
  return `https://www.instagram.com/${handle.replace(/\s+/g, '')}/`
}

// -- Live brand bindings ------------------------------------------------
export let BRAND_EN = DEFAULT_SHOP_PROFILE.name
export let BRAND_SUBTITLE = DEFAULT_SHOP_PROFILE.businessType
export let BRAND_OWNER_NAME = DEFAULT_SHOP_PROFILE.ownerName
export let BRAND_LOGO = DEFAULT_LOGO

export let BRAND_PRIMARY_PHONE_DISPLAY = DEFAULT_SHOP_PROFILE.phone
export let BRAND_PRIMARY_PHONE_E164 = toE164(DEFAULT_SHOP_PROFILE.phone)
export let BRAND_SECONDARY_PHONE_DISPLAY = DEFAULT_SHOP_PROFILE.shopContact
export let BRAND_SECONDARY_PHONE_E164 = toE164(DEFAULT_SHOP_PROFILE.shopContact)
export let BRAND_THIRD_PHONE_DISPLAY = DEFAULT_SHOP_PROFILE.shopContact
export let BRAND_THIRD_PHONE_E164 = toE164(DEFAULT_SHOP_PROFILE.shopContact)
export let BRAND_PHONE_DISPLAY = DEFAULT_SHOP_PROFILE.phone
export let BRAND_PHONE_E164 = toE164(DEFAULT_SHOP_PROFILE.phone)
export let BRAND_WHATSAPP = DEFAULT_SHOP_PROFILE.shopContact
export let WHATSAPP_NUM = toE164(DEFAULT_SHOP_PROFILE.shopContact)
export let BRAND_WHATSAPP_LINK = `https://api.whatsapp.com/send?phone=${toE164(DEFAULT_SHOP_PROFILE.shopContact)}`
export let BRAND_EMAIL = DEFAULT_SHOP_PROFILE.email
export let BRAND_ADDRESS = DEFAULT_SHOP_PROFILE.address
export const BRAND_LOCATION_LINK = '#'
export let BRAND_INSTAGRAM = toInstagramHandle(DEFAULT_SHOP_PROFILE.instagramId)
export let BRAND_INSTAGRAM_LINK = toInstagramLink(DEFAULT_SHOP_PROFILE.instagramId)
export let BRAND_UPI_ID = DEFAULT_SHOP_PROFILE.upiId
export let BRAND_UPI_PAYEE = DEFAULT_SHOP_PROFILE.name
export let BRAND_GPAY_NUMBER = DEFAULT_SHOP_PROFILE.gpayNumber
export let BRAND_UPI_MESSAGE = DEFAULT_SHOP_PROFILE.upiMessage

const notLegacy = (v: unknown): string => (typeof v === 'string' && !isOld(v) ? v : '')

/** Maps a store_settings row (snake_case or camelCase) to a ShopProfile. */
export const profileFromSettings = (row: any): ShopProfile => ({
  name: notLegacy(row?.name) || DEFAULT_SHOP_PROFILE.name,
  ownerName: fresh(row?.owner_name ?? row?.ownerName) || DEFAULT_SHOP_PROFILE.ownerName,
  businessType: fresh(row?.business_type || row?.businessType) || DEFAULT_SHOP_PROFILE.businessType,
  phone: fresh(row?.phone) || DEFAULT_SHOP_PROFILE.phone,
  shopContact: fresh(row?.shop_contact ?? row?.shopContact) || DEFAULT_SHOP_PROFILE.shopContact,
  email: fresh(row?.email) || DEFAULT_SHOP_PROFILE.email,
  address: fresh(row?.address) || DEFAULT_SHOP_PROFILE.address,
  instagramId: fresh(row?.instagram_id ?? row?.instagramId) || DEFAULT_SHOP_PROFILE.instagramId,
  logoUrl: notLegacy(row?.logo_url || row?.logoUrl) || DEFAULT_SHOP_PROFILE.logoUrl,
  upiId: row?.upi_id ?? row?.upiId ?? DEFAULT_SHOP_PROFILE.upiId,
  upiPayeeName: fresh(row?.upi_payee_name ?? row?.upiPayeeName) || DEFAULT_SHOP_PROFILE.upiPayeeName,
  gpayNumber: fresh(row?.gpay_number ?? row?.gpayNumber) || DEFAULT_SHOP_PROFILE.gpayNumber,
  upiMessage: fresh(row?.upi_message || row?.upiMessage) || DEFAULT_SHOP_PROFILE.upiMessage,
})

/** True when the given profile differs from what this browser has cached. */
export const isProfileStale = (profile: ShopProfile): boolean =>
  JSON.stringify(readCachedProfile()) !== JSON.stringify({ ...DEFAULT_SHOP_PROFILE, ...profile })

/** Point every brand binding at the saved shop profile. */
export const applyShopProfile = (profile: Partial<ShopProfile>, cache = true) => {
  const next: ShopProfile = { ...DEFAULT_SHOP_PROFILE, ...profile }

  BRAND_EN = next.name || DEFAULT_SHOP_PROFILE.name
  BRAND_SUBTITLE = next.businessType || ''
  BRAND_OWNER_NAME = next.ownerName || ''
  BRAND_LOGO = next.logoUrl || DEFAULT_LOGO

  BRAND_PRIMARY_PHONE_DISPLAY = next.phone || ''
  BRAND_PRIMARY_PHONE_E164 = toE164(next.phone)
  BRAND_SECONDARY_PHONE_DISPLAY = next.shopContact || next.phone || ''
  BRAND_SECONDARY_PHONE_E164 = toE164(next.shopContact || next.phone)
  BRAND_THIRD_PHONE_DISPLAY = BRAND_SECONDARY_PHONE_DISPLAY
  BRAND_THIRD_PHONE_E164 = BRAND_SECONDARY_PHONE_E164
  BRAND_PHONE_DISPLAY = BRAND_PRIMARY_PHONE_DISPLAY
  BRAND_PHONE_E164 = BRAND_PRIMARY_PHONE_E164
  BRAND_WHATSAPP = BRAND_SECONDARY_PHONE_DISPLAY
  WHATSAPP_NUM = BRAND_SECONDARY_PHONE_E164
  BRAND_WHATSAPP_LINK = `https://api.whatsapp.com/send?phone=${BRAND_SECONDARY_PHONE_E164}`

  BRAND_EMAIL = next.email || ''
  BRAND_ADDRESS = next.address || ''
  BRAND_INSTAGRAM = toInstagramHandle(next.instagramId)
  BRAND_INSTAGRAM_LINK = toInstagramLink(next.instagramId)
  BRAND_UPI_ID = (next.upiId || '').trim()
  BRAND_UPI_PAYEE = (next.upiPayeeName || '').trim() || BRAND_EN
  BRAND_GPAY_NUMBER = (next.gpayNumber || '').trim()
  BRAND_UPI_MESSAGE = next.upiMessage || DEFAULT_UPI_MESSAGE

  if (cache && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage failures
    }
  }
}

// Hydrate synchronously from cache
if (typeof window !== 'undefined') {
  applyShopProfile(readCachedProfile(), false)
}

export const setShopLogoDataUrl = (dataUrl: string | null) => {
  if (typeof window === 'undefined') return
  try {
    if (dataUrl) window.localStorage.setItem(LOGO_DATA_CACHE_KEY, dataUrl)
    else window.localStorage.removeItem(LOGO_DATA_CACHE_KEY)
  } catch {
    // Ignore storage failures
  }
}

export const getShopLogoDataUrl = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(LOGO_DATA_CACHE_KEY)
  } catch {
    return null
  }
}
