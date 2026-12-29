'use client'

import React, { useMemo } from 'react'
import type { BarcodeSettings, LabelSizeConfig } from '@/lib/barcode'
import { LABEL_CSS, labelHtml } from '@/lib/barcodeLabel'

const MM_PX = 3.7795

/** The printed label, enlarged to fit a box on screen. Same HTML and styles as the printer gets. */
export function BarcodeLabel({
  item,
  size,
  settings,
  maxWidth,
  maxHeight,
}: {
  item: Parameters<typeof labelHtml>[0]
  size: LabelSizeConfig
  settings: BarcodeSettings
  maxWidth: number
  maxHeight: number
}) {
  const w = size.widthMm * MM_PX
  const h = size.heightMm * MM_PX
  const scale = Math.min(maxWidth / w, maxHeight / h)
  const { productName, variantName, barcodeValue, price, header, line1, line2, line3, line4 } = item
  const html = useMemo(
    () => labelHtml({ productName, variantName, barcodeValue, price, header, line1, line2, line3, line4 }, size, settings),
    [productName, variantName, barcodeValue, price, header, line1, line2, line3, line4, size, settings],
  )
  return (
    <div
      data-testid="barcode-label"
      className="overflow-hidden rounded-md border border-black/15 bg-white shadow-[0_12px_30px_-12px_rgba(21,101,192,0.45)]"
      style={{ width: Math.round(w * scale), height: Math.round(h * scale) }}
    >
      <style>{LABEL_CSS}</style>
      {/* Every text in this HTML is escaped by labelHtml. */}
      <div style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: 'top left' }} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
