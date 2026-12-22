/**
 * Preferred Colour Theme = selected CARD COLOUR + WHITE.
 *
 * Defaults to Akshaya blue (#002A9A) with lighter blue accents.
 * Driven by CSS variables holding raw RGB channels so Tailwind opacity modifiers keep working.
 */

export const DEFAULT_CARD_COLOR = '#002A9A'

const THEME_CACHE_KEY = 'shop-card-color'
/** Each counter (Retail / Wholesale) keeps its own colour. */
const themeKey = () => {
  try {
    return window.localStorage.getItem('akshaya_sale_channel') === 'wholesale' ? `${THEME_CACHE_KEY}:wholesale` : THEME_CACHE_KEY
  } catch {
    return THEME_CACHE_KEY
  }
}
/** The previous shop's black-and-gold colours are never used again. */
const OLD_THEME_COLOURS = new Set(['#0B0B0B', '#1F1F1F', '#D4AF37', '#B8893E', '#111827', '#27272A'])
const freshColour = (hex?: string | null) => {
  const clean = normalizeHex(hex || '')
  return clean && !OLD_THEME_COLOURS.has(clean) ? clean : DEFAULT_CARD_COLOR
}

type Rgb = { r: number; g: number; b: number }

export const normalizeHex = (value: string): string => {
  const raw = (value || '').trim()
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(raw)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase()
  const full = /^#?([0-9a-f]{6})$/i.exec(raw)
  return full ? `#${full[1].toUpperCase()}` : ''
}

export const isValidHex = (value: string) => normalizeHex(value) !== ''

const toRgb = (hex: string): Rgb => {
  const safe = normalizeHex(hex) || DEFAULT_CARD_COLOR
  return {
    r: parseInt(safe.slice(1, 3), 16),
    g: parseInt(safe.slice(3, 5), 16),
    b: parseInt(safe.slice(5, 7), 16),
  }
}

const channels = ({ r, g, b }: Rgb) => `${r} ${g} ${b}`

/** Mix towards white — this is the "+ WHITE" half of the theme. */
const mixWhite = ({ r, g, b }: Rgb, amount: number): Rgb => ({
  r: Math.round(r + (255 - r) * amount),
  g: Math.round(g + (255 - g) * amount),
  b: Math.round(b + (255 - b) * amount),
})


/** Readable text colour on top of the card colour (white unless very light). */
export const contrastOn = (hex: string): '#FFFFFF' | '#111111' => {
  const { r, g, b } = toRgb(hex)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.68 ? '#111111' : '#FFFFFF'
}

/** Applies the card colour to the document as CSS variables. */
export const applyShopTheme = (hex?: string) => {
  if (typeof document === 'undefined') return
  const base = freshColour(hex)
  const rgb = toRgb(base)
  const root = document.documentElement
  root.style.setProperty('--shop-card-rgb', channels(rgb))
  root.style.setProperty('--shop-accent-rgb', '47 111 237')
  root.style.setProperty('--shop-soft-rgb', '243 247 255')
  // Page background is ultra-light clean tint #F3F7FF
  root.style.setProperty('--shop-tint-rgb', '243 247 255')
  // Deep chrome uses Akshaya blue #002A9A
  root.style.setProperty('--shop-deep-rgb', channels(rgb))
  root.style.setProperty('--shop-on-card', contrastOn(base))
  try {
    window.localStorage.setItem(themeKey(), base)
  } catch {
    // Ignore storage failures
  }
}

export const readCachedCardColor = (): string => {
  if (typeof window === 'undefined') return DEFAULT_CARD_COLOR
  try {
    return freshColour(window.localStorage.getItem(themeKey()) ?? window.localStorage.getItem(THEME_CACHE_KEY))
  } catch {
    return DEFAULT_CARD_COLOR
  }
}

export const resolveCardColorHex = (): string => readCachedCardColor()

const toHex = ({ r, g, b }: Rgb) =>
  `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`.toUpperCase()

export const resolveCardSoftHex = (): string => toHex(mixWhite(toRgb(readCachedCardColor()), 0.85))

export const CARD_COLOR_PRESETS = [
  '#002A9A', // Akshaya blue (primary)
  '#1E3A8A', // Navy
  '#1D4ED8', // Royal blue
  '#2F6FED', // Bright blue
  '#0369A1', // Ocean blue
]

/** Named colours offered in Store Settings. */
export const CARD_COLOR_OPTIONS: { name: string; hex: string }[] = [
  { name: 'Akshaya Blue', hex: '#002A9A' },
  { name: 'Navy', hex: '#1E3A8A' },
  { name: 'Royal Blue', hex: '#1D4ED8' },
  { name: 'Bright Blue', hex: '#2F6FED' },
  { name: 'Ocean Blue', hex: '#0369A1' },
  { name: 'Midnight Navy', hex: '#14213D' },
  { name: 'Deep Maroon', hex: '#5E0B2B' },
  { name: 'Emerald', hex: '#0F5132' },
  { name: 'Bronze', hex: '#8A5A2B' },
]

/** Lightens (amount > 0, towards white) or darkens (amount < 0, towards black) a hex colour. */
export const shadeHex = (hex: string, amount: number): string => {
  const { r, g, b } = toRgb(hex)
  const mix = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount))
  return toHex({ r: mix(r), g: mix(g), b: mix(b) })
}
