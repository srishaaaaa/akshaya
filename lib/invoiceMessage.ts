import { BRAND_EN, INSTAGRAM_PROFILE_LINK } from './brand'
import { realCustomerName } from './customerName'

const CAMERA = String.fromCodePoint(0x1f4f8) // 📸
const RECEIPT = String.fromCodePoint(0x1f9fe) // 🧾

/** "Hello Priya!" - or just "Hello!" for bills without a customer name. */
const greeting = (name?: string | null) => {
  const n = realCustomerName(name)
  return n ? `Hello ${n}!` : 'Hello!'
}

/**
 * Customer WhatsApp message for a bill or advance receipt.
 * `summary` holds the amount lines (already formatted); `link` is the invoice / receipt page.
 */
export function buildCustomerMessage(opts: {
  customerName?: string | null
  docLabel: 'tax invoice' | 'advance receipt' | 'quotation'
  docNo: string
  summary: string[]
  link: string
}): string {
  const shop = BRAND_EN
  // Never show an internal database id as the bill number.
  const docNo = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(opts.docNo) ? '' : opts.docNo
  const lines = [
    greeting(opts.customerName),
    '',
    `Thank you for shopping with *${shop}*!`,
    `Your ${opts.docLabel}${docNo ? ` #${docNo}` : ''} is ready.`,
    '',
    ...opts.summary,
    '',
    `${RECEIPT} View / download your ${opts.docLabel}:`,
    opts.link,
    '',
    'We truly appreciate your purchase and would love to hear about your shopping experience.',
    '',
    `${CAMERA} Follow us on Instagram: ${INSTAGRAM_PROFILE_LINK}`,
    '',
    `Thank you for choosing ${shop}!`,
  ]
  return lines.join('\n').replace(/\n{3,}/g, '\n\n')
}
