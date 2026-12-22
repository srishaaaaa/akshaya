/**
 * Shop / company profile used everywhere the app shows shop details
 * (navbar, footer, invoice header, PDF, thermal receipt, admin shell...).
 *
 * Single source of truth dynamically synced with Store Settings.
 */

const PROFILE_CACHE_KEY = 'shop-profile'
const LOGO_DATA_CACHE_KEY = 'shop-logo-data'

/** Retail and Wholesale are separate counters, each with its own shop profile. */
export type SaleChannel = 'retail' | 'wholesale'
export const SALE_CHANNEL_KEY = 'akshaya_sale_channel'
/** The counter this browser is billing on (set by the sidebar switch). */
export const getActiveChannel = (): SaleChannel => {
  if (typeof window === 'undefined') return 'retail'
  try {
    return window.localStorage.getItem(SALE_CHANNEL_KEY) === 'wholesale' ? 'wholesale' : 'retail'
  } catch {
    return 'retail'
  }
}
const profileKey = (channel: SaleChannel) => (channel === 'wholesale' ? `${PROFILE_CACHE_KEY}:wholesale` : PROFILE_CACHE_KEY)
const logoKey = (channel: SaleChannel) => (channel === 'wholesale' ? `${LOGO_DATA_CACHE_KEY}:wholesale` : LOGO_DATA_CACHE_KEY)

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
  /** UPI ID (VPA) that QR codes and payment links pay to, e.g. 9003281076@okaxis */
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
  name: "Akshaya Products",
  ownerName: 'Gouthaman R S',
  businessType: 'Suppliers of Garlic',
  phone: '90032 81076',
  shopContact: '80720 19838',
  email: 'akshayaproducts14@gmail.com',
  address: '20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086',
  instagramId: 'akshayaproducts',
  logoUrl: '/logo.png',
  upiId: '',
  upiPayeeName: "Akshaya Products",
  gpayNumber: '90032 81076',
  upiMessage: DEFAULT_UPI_MESSAGE,
}

export const DEFAULT_LOGO = '/logo.png'

// -- Old-shop clean-up ---------------------------------------------------
/*
 * The app used to belong to another shop (Mr.Black men's wear, Coimbatore).
 * Databases and browsers set up back then can still hold that shop's details.
 * These helpers swap any of those old values for the Akshaya Products details,
 * so old details are never shown, printed or paid to.
 */
const OLD_TEXT = [/mr\.?\s*black/i, /mrblack/i, /men'?s\s*wear/i, /hariharan/i, /asokapuram/i, /coimbatore/i, /nggo/i, /hm\s*boutique/i]
const OLD_PHONE = '6381267329'
/** The previous black-and-gold theme colours. */
const OLD_COLOURS = new Set(['#0B0B0B', '#1F1F1F', '#D4AF37', '#B8893E', '#111827', '#27272A'])

export const isLegacyText = (value: unknown): boolean => {
  const s = String(value ?? '')
  if (!s.trim()) return false
  if (s.replace(/\D/g, '').includes(OLD_PHONE)) return true
  return OLD_TEXT.some((re) => re.test(s))
}

export const isLegacyColour = (value: unknown): boolean => OLD_COLOURS.has(String(value ?? '').trim().toUpperCase())

/** Replaces the old shop name inside free text such as message templates. */
const swapNames = (text: string) =>
  text
    .replace(/mr\.?\s*black\s*men'?s\s*wear/gi, DEFAULT_SHOP_PROFILE.name)
    .replace(/mr\.?\s*black/gi, DEFAULT_SHOP_PROFILE.name)

const NEW_DEFAULT_COLOUR = '#002A9A'

/** store_settings column -> new value used when the stored value is from the old shop. */
const COLUMN_DEFAULTS: Record<string, string> = {
  name: DEFAULT_SHOP_PROFILE.name,
  owner_name: DEFAULT_SHOP_PROFILE.ownerName,
  business_type: DEFAULT_SHOP_PROFILE.businessType,
  phone: DEFAULT_SHOP_PROFILE.phone,
  shop_contact: DEFAULT_SHOP_PROFILE.shopContact,
  email: DEFAULT_SHOP_PROFILE.email,
  address: DEFAULT_SHOP_PROFILE.address,
  instagram_id: DEFAULT_SHOP_PROFILE.instagramId,
  upi_payee_name: DEFAULT_SHOP_PROFILE.upiPayeeName,
  gpay_number: DEFAULT_SHOP_PROFILE.gpayNumber,
  upi_id: '', // never keep the old owner's UPI ID: payments would go to them
}

/**
 * Cleans a store_settings row. Returns the cleaned row and the columns that changed
 * (so the caller can save the fix back to the database).
 */
export function cleanShopRow<T extends Record<string, any> | null | undefined>(row: T): { row: T; changes: Record<string, any> } {
  if (!row) return { row, changes: {} }
  const changes: Record<string, any> = {}
  const wasOldShop = isLegacyText(row.name) || isLegacyText(row.owner_name)

  for (const [col, fresh] of Object.entries(COLUMN_DEFAULTS)) {
    if (col in row && isLegacyText(row[col])) changes[col] = fresh
  }
  if ('card_color' in row && (isLegacyColour(row.card_color) || (wasOldShop && !row.card_color))) {
    changes.card_color = NEW_DEFAULT_COLOUR
  }
  if ('logo_url' in row && wasOldShop && row.logo_url && row.logo_url !== DEFAULT_SHOP_PROFILE.logoUrl) {
    changes.logo_url = DEFAULT_SHOP_PROFILE.logoUrl
  }
  for (const col of ['upi_message', 'birthday_message']) {
    if (col in row && typeof row[col] === 'string' && isLegacyText(row[col])) changes[col] = swapNames(row[col])
  }
  return { row: { ...row, ...changes } as T, changes }
}

/** Same clean-up for a cached ShopProfile (camelCase). */
export function cleanShopProfile(profile: ShopProfile): ShopProfile {
  const next = { ...profile }
  const wasOldShop = isLegacyText(profile.name) || isLegacyText(profile.ownerName)
  const keys: (keyof ShopProfile)[] = ['name', 'ownerName', 'businessType', 'phone', 'shopContact', 'email', 'address', 'instagramId', 'upiPayeeName', 'gpayNumber']
  for (const k of keys) {
    if (isLegacyText(profile[k])) (next as any)[k] = DEFAULT_SHOP_PROFILE[k]
  }
  if (isLegacyText(profile.upiId)) next.upiId = ''
  if (wasOldShop && profile.logoUrl !== DEFAULT_SHOP_PROFILE.logoUrl) next.logoUrl = DEFAULT_SHOP_PROFILE.logoUrl
  if (isLegacyText(profile.upiMessage)) next.upiMessage = swapNames(profile.upiMessage)
  return next
}


/** Shop GSTIN printed on every invoice (from the Akshaya Products bill book). */
export const BRAND_GSTIN = '33BRUPG0021R1ZK'

export const DEFAULT_INVOICE_TERMS: string[] = [
  "Goods once sold cannot be taken back.",
];

const readCachedProfile = (channel: SaleChannel = getActiveChannel()): ShopProfile => {
  if (typeof window === 'undefined') return DEFAULT_SHOP_PROFILE
  try {
    // A wholesale profile that was never saved falls back to the retail one.
    const raw = window.localStorage.getItem(profileKey(channel)) ?? (channel === 'wholesale' ? window.localStorage.getItem(PROFILE_CACHE_KEY) : null)
    if (!raw) return DEFAULT_SHOP_PROFILE
    const parsed = JSON.parse(raw) as Partial<ShopProfile>
    return cleanShopProfile({ ...DEFAULT_SHOP_PROFILE, ...parsed })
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

/** The saved shop profile of one counter (for invoices printed for that counter). */
export const getShopProfile = (channel: SaleChannel = getActiveChannel()): ShopProfile => readCachedProfile(channel)

/** Saves a counter's profile in this browser without making it the active one. */
export const cacheShopProfile = (profile: Partial<ShopProfile>, channel: SaleChannel) => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(profileKey(channel), JSON.stringify(cleanShopProfile({ ...DEFAULT_SHOP_PROFILE, ...profile })))
  } catch {
    // Ignore storage failures
  }
}

/** Maps a store_settings row (snake_case or camelCase) to a ShopProfile. */
export const profileFromSettings = (row: any): ShopProfile => cleanShopProfile({
  name: row?.name || DEFAULT_SHOP_PROFILE.name,
  ownerName: row?.owner_name ?? row?.ownerName ?? DEFAULT_SHOP_PROFILE.ownerName,
  businessType: row?.business_type || row?.businessType || DEFAULT_SHOP_PROFILE.businessType,
  phone: row?.phone || DEFAULT_SHOP_PROFILE.phone,
  shopContact: row?.shop_contact ?? row?.shopContact ?? DEFAULT_SHOP_PROFILE.shopContact,
  email: row?.email ?? DEFAULT_SHOP_PROFILE.email,
  address: row?.address ?? DEFAULT_SHOP_PROFILE.address,
  instagramId: row?.instagram_id ?? row?.instagramId ?? DEFAULT_SHOP_PROFILE.instagramId,
  logoUrl: row?.logo_url || row?.logoUrl || DEFAULT_SHOP_PROFILE.logoUrl,
  upiId: row?.upi_id ?? row?.upiId ?? DEFAULT_SHOP_PROFILE.upiId,
  upiPayeeName: row?.upi_payee_name ?? row?.upiPayeeName ?? DEFAULT_SHOP_PROFILE.upiPayeeName,
  gpayNumber: row?.gpay_number ?? row?.gpayNumber ?? DEFAULT_SHOP_PROFILE.gpayNumber,
  upiMessage: row?.upi_message || row?.upiMessage || DEFAULT_SHOP_PROFILE.upiMessage,
})

/** True when the given profile differs from what this browser has cached. */
export const isProfileStale = (profile: ShopProfile, channel: SaleChannel = getActiveChannel()): boolean => {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(profileKey(channel))
    if (!raw) return true
    return JSON.stringify(cleanShopProfile({ ...DEFAULT_SHOP_PROFILE, ...JSON.parse(raw) })) !== JSON.stringify(cleanShopProfile({ ...DEFAULT_SHOP_PROFILE, ...profile }))
  } catch {
    return false
  }
}

/** Point every brand binding at the saved shop profile. */
export const applyShopProfile = (profile: Partial<ShopProfile>, cache = true, channel: SaleChannel = getActiveChannel()) => {
  const next: ShopProfile = cleanShopProfile({ ...DEFAULT_SHOP_PROFILE, ...profile })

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
      window.localStorage.setItem(profileKey(channel), JSON.stringify(next))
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
    if (dataUrl) window.localStorage.setItem(logoKey(getActiveChannel()), dataUrl)
    else window.localStorage.removeItem(logoKey(getActiveChannel()))
  } catch {
    // Ignore storage failures
  }
}

export const getShopLogoDataUrl = (): string | null => {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(logoKey(getActiveChannel()))
  } catch {
    return null
  }
}
