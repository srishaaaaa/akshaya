// lib/barcodeLabel.ts
//
// One label design for the live preview, the Print Preview sheet and the printer, so what is shown is
// what is printed. Sizes are in mm / pt; a preview only scales the finished label up.

import { BRAND_EN } from './brand';
import { generateBarcodeSvgString, type BarcodeQueueItem, type BarcodeSettings, type LabelSizeConfig } from './barcode';

/** Which selling price goes on the label. '' = no price line, Line 3 is typed by hand. */
export type LabelSellingType = '' | 'RETAIL' | 'WHOLESALE' | 'BOTH';

export const LABEL_SELLING_TYPES: readonly (readonly [Exclude<LabelSellingType, ''>, string])[] = [
  ['RETAIL', 'Price'],
];

export type LabelPrices = { retail: number | null; wholesale: number | null };

/** "₹100", "₹99.50". */
export const labelMoney = (n: number): string =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

const has = (n: number | null): n is number => n !== null && n > 0;

/**
 * The lines the Selling Type fills in. A line that is not in the answer stays the person's own text.
 *   Retail    -> Line 3 "Retail: ₹x"
 *   Wholesale -> Line 3 "Wholesale: ₹x"
 *   Both      -> Line 3 "Retail: ₹x", Line 4 "Wholesale: ₹x"
 * `problem` names a price that is not set; such a label must not be printed.
 */
export function sellingPriceLines(type: LabelSellingType, prices: LabelPrices): { line3?: string; line4?: string; problem?: string } {
  if (!type) return {};
  const missing: string[] = [];
  const line = (label: string, n: number | null) => {
    if (has(n)) return `${label}: ${labelMoney(n)}`;
    missing.push(label);
    return '';
  };
  const out: { line3?: string; line4?: string; problem?: string } = {};
  if (type === 'WHOLESALE') out.line3 = line('Wholesale', prices.wholesale);
  else out.line3 = line('Price', prices.retail);
  if (type === 'BOTH') out.line4 = line('Wholesale', prices.wholesale);
  if (missing.length) {
    out.problem = `${missing.join(' and ')} price is not set for this product. Add it in Inventory (Edit product), or pick another Selling Type.`;
  }
  return out;
}

const MM_PX = 3.7795; // 1 mm in CSS px
const PT_MM = 0.3528;

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type LabelText = Pick<BarcodeQueueItem, 'productName' | 'variantName' | 'barcodeValue' | 'price' | 'header' | 'line1' | 'line2' | 'line3' | 'line4'>;

/** The finished label as HTML (inline sizes; pair it with labelCss). */
export function labelHtml(item: LabelText, size: LabelSizeConfig, settings: BarcodeSettings): string {
  const small = size.heightMm <= 25;
  const large = size.heightMm >= 40;
  const pick = (s: number, m: number, l: number) => (small ? s : large ? l : m);
  const innerW = size.widthMm - pick(2.4, 3.2, 3.2);

  // Each line shrinks to fit the label's width before it is ever cut off.
  const row = (cls: string, text: string, pt: number, em: number) => {
    const fit = innerW / (Math.max(1, text.length) * PT_MM * em);
    const s = Math.max(4.5, Math.min(pt, fit));
    return { cls, text, pt: s, h: s * PT_MM * 1.12 };
  };
  const top: ReturnType<typeof row>[] = [];
  const bottom: ReturnType<typeof row>[] = [];
  const title = item.line1.trim() || `${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`;
  if (settings.showCompanyName) top.push(row('header', item.header.trim() || BRAND_EN, pick(7, 8.5, 10.5), 0.74));
  if (settings.showItemName) top.push(row('prod-title', title, pick(6.5, 8, 9.5), 0.55));

  const l2 = item.line2.trim();
  const l3 = settings.showSalePrice ? item.line3.trim() || (item.price > 0 ? labelMoney(item.price) : '') : '';
  const l4 = item.line4.trim();
  const twoPrices = Boolean(l3) && /₹/.test(l4);
  const pricePt = twoPrices ? pick(7, 9, 11) : pick(8, 9.5, 12);
  const tagPt = pick(5.5, 7, 8.5);
  // Line 2 and Line 3 share a row while both fit on it; otherwise each has its own.
  const oneRow = Boolean(l2 && l3 && !l4) && l2.length * tagPt * PT_MM * 0.55 + l3.length * pricePt * PT_MM * 0.58 + 2 < innerW;
  if (!oneRow) {
    if (l2) bottom.push(row('tag', l2, tagPt, 0.55));
    if (l3) bottom.push(row('price', l3, pricePt, 0.58));
  }
  if (l4) bottom.push(row(twoPrices ? 'price' : 'tag', l4, twoPrices ? pricePt : tagPt, twoPrices ? 0.58 : 0.55));

  const padY = pick(0.6, 1, 1);
  const rowH = oneRow ? pricePt * PT_MM * 1.12 : 0;
  const lineCount = top.length + bottom.length + (oneRow ? 1 : 0);
  const textH = [...top, ...bottom].reduce((s, r) => s + r.h, 0) + rowH + lineCount * 0.25;
  // The code is its own line of text under the bars, so it is never squeezed or cut with them.
  const codePt = pick(5.5, 7, 8);
  const codeH = codePt * PT_MM * 1.12 + 0.25;
  const boxMm = Math.max(4, size.heightMm - padY * 2 - textH - codeH - 1.5);

  // Bars are drawn at the size they are printed: as wide as the label allows, filling the height left.
  const code = (item.barcodeValue || 'BB0000000').trim();
  const measure = generateBarcodeSvgString(code, { width: 1, height: 10, displayValue: false, margin: 0 });
  const modules = Number(/width="([\d.]+)/.exec(measure)?.[1]) || (code.length + 3) * 11 + 2;
  const svg = generateBarcodeSvgString(code, {
    width: Math.min(1.7, Math.floor(((innerW * 0.96 * MM_PX) / modules) * 100) / 100),
    height: Math.max(12, Math.floor(boxMm * MM_PX)),
    margin: 0,
    displayValue: false,
  });

  const div = (r: ReturnType<typeof row>) => `<div class="lbl-line ${r.cls}" style="font-size:${r.pt.toFixed(2)}pt">${esc(r.text)}</div>`;
  return `<div class="label-sticker" style="width:${size.widthMm}mm;height:${size.heightMm}mm;padding:${padY}mm ${pick(1.2, 1.6, 1.6)}mm">
${top.map(div).join('')}
<div class="barcode-box">${svg}</div>
<div class="lbl-line code" style="font-size:${codePt}pt">${esc(code)}</div>
${oneRow || bottom.length ? `<div class="lbl-foot">${
    oneRow
      ? `<div class="lbl-row"><span class="tag" style="font-size:${tagPt}pt">${esc(l2)}</span><span class="price" style="font-size:${pricePt}pt">${esc(l3)}</span></div>`
      : ''
  }${bottom.map(div).join('')}</div>` : ''}
</div>`;
}

/** Styles of the label, the same on screen and on paper. */
export const LABEL_CSS = `
.label-sticker { box-sizing: border-box; display: flex; flex-direction: column; align-items: center; text-align: center; overflow: hidden; flex-shrink: 0; background: #fff; color: #000; font-family: Arial, Helvetica, sans-serif; break-inside: avoid; page-break-inside: avoid; }
.label-sticker .lbl-line { width: 100%; flex-shrink: 0; line-height: 1.12; margin-bottom: 0.25mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.label-sticker .header { font-weight: 900; text-transform: uppercase; }
.label-sticker .prod-title { font-weight: 700; }
.label-sticker .code { letter-spacing: 0.06em; }
.label-sticker .barcode-box { width: 100%; flex: 1; min-height: 0; display: flex; justify-content: center; align-items: center; margin: 0.3mm 0; overflow: hidden; }
.label-sticker .barcode-box svg { display: block; max-width: 100%; max-height: 100%; }
.label-sticker .lbl-foot { width: 100%; flex-shrink: 0; border-top: 0.6pt solid #000; padding-top: 0.4mm; }
.label-sticker .lbl-row { display: flex; justify-content: space-between; align-items: baseline; gap: 1mm; line-height: 1.12; }
.label-sticker .tag { font-weight: 700; color: #333; white-space: nowrap; }
.label-sticker .price { font-weight: 900; white-space: nowrap; }
`;
