// English / தமிழ் labels for the POS. Only fixed screen labels are translated (Add New Product,
// Billing → Customer Details, Order Items and Current Order); names, prices, customer details and
// anything typed or stored are never translated. Add a key here to translate another label later.

export type UiLang = 'en' | 'ta';

export const UI_LANGS: { id: UiLang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'ta', label: 'தமிழ்' },
];

const TA = {
  // Inventory → Add New Product
  basicDetails: 'அடிப்படை விவரங்கள்',
  productName: 'பொருளின் பெயர்',
  category: 'வகை',
  description: 'விளக்கம்',
  sellingType: 'விற்பனை வகை',
  loose: 'சில்லறை',
  packaged: 'பொட்டலமாக',
  looseStock: 'சில்லறை இருப்பு',
  packageSizes: 'பொட்டல அளவுகள்',
  packetSize: 'பொட்டல அளவு',
  openingPacks: 'ஆரம்ப பொட்டல எண்ணிக்கை',
  openingQuantity: 'ஆரம்ப அளவு',
  currentStock: 'தற்போதைய இருப்பு',
  unit: 'அலகு',
  measurementUnit: 'அளவீட்டு அலகு',
  packType: 'பொட்டல வகை',
  productImage: 'பொருளின் படம்',
  lowStockAlert: 'குறைந்த இருப்பு எச்சரிக்கை',
  sellingPrice: 'விற்பனை விலை',
  costPrice: 'கொள்முதல் விலை',
  saveProduct: 'பொருளைச் சேமிக்கவும்',
  hsnCode: 'HSN குறியீடு',
  gstRate: 'GST விகிதம்',
  gstSettings: 'GST',
  pricesGstMode: 'விலைகள் GST உட்பட / தனியாக',
  retail: 'சில்லறை விற்பனை',
  wholesale: 'மொத்த விற்பனை',
  retailPrice: 'சில்லறை விலை',
  wholesalePrice: 'மொத்த விலை',
  inclusive: 'GST உட்பட',
  exclusive: 'GST தனியாக',
  // Billing → Customer Details
  customerDetails: 'வாடிக்கையாளர் விவரங்கள்',
  customerName: 'வாடிக்கையாளர் பெயர்',
  mobileNumber: 'கைபேசி எண்',
  billDate: 'ரசீது தேதி',
  additionalDetails: 'கூடுதல் விவரங்கள்',
  remarks: 'குறிப்புகள்',
  gstin: 'GST எண்',
  sellingTypeBill: 'விற்பனை வகை',
  // Billing → Order Items
  orderItems: 'ஆர்டர் பொருட்கள்',
  addToCatalog: 'பட்டியலில் சேர்க்கவும்',
  product: 'பொருள்',
  quantity: 'அளவு',
  price: 'விலை',
  amount: 'தொகை',
  // Billing → Current Order
  currentOrder: 'தற்போதைய ஆர்டர்',
  source: 'மூலம்',
  customer: 'வாடிக்கையாளர்',
  phone: 'கைபேசி',
  manualDiscount: 'கைமுறை தள்ளுபடி',
  couponDiscount: 'கூப்பன் தள்ளுபடி',
  discount: 'தள்ளுபடி',
  subtotal: 'மொத்தத் தொகை',
  delivery: 'டெலிவரி கட்டணம்',
  gst: 'சரக்கு மற்றும் சேவை வரி',
  nonGstBill: 'GST இல்லாத ரசீது',
  gstInvoice: 'GST ரசீது',
  financialOptions: 'நிதி விருப்பங்கள்',
  cash: 'ரொக்கம்',
  split: 'பிரித்து',
  credit: 'கடன்',
  quotation: 'விலைப்புள்ளி',
  grandTotal: 'இறுதித் தொகை',
  totalAmount: 'மொத்தத் தொகை',
  amountReceived: 'பெற்ற தொகை',
  createInvoice: 'ரசீதை உருவாக்கவும்',
  saveAsAdvanceOrder: 'முன்பண ஆர்டராகச் சேமிக்கவும்',
  createQuotation: 'விலைப்புள்ளியை உருவாக்கவும்',
} as const;

export type UiKey = keyof typeof TA;

/** The Tamil label for `key` in Tamil mode; otherwise the English text the screen already shows. */
export function tr(lang: UiLang, key: UiKey, english: string): string {
  return lang === 'ta' ? TA[key] : english;
}

export const UI_LANG_STORAGE = {
  product: 'rnr_ui_lang_product',
  billing: 'rnr_ui_lang_billing',
} as const;
