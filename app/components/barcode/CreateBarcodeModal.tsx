'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Settings,
  Plus,
  Printer,
  Sparkles,
  Info,
  CheckCircle,
  AlertCircle,
  ChevronDown,
  ScanBarcode,
  Package,
  Type,
  ListChecks,
  Minus,
} from 'lucide-react'
import {
  type BarcodeQueueItem,
  type BarcodeSettings,
  type LabelSizeConfig,
  getStoredBarcodeSettings,
  getAllLabelSizes,
  renderBarcodeSvg,
  generateBarcodeSvgString,
  generateItemCode,
} from '@/lib/barcode'
import { BRAND_EN } from '@/lib/brand'
import { assignBarcodes } from '@/app/pos/barcodeActions'
import { BarcodeSettingsDrawer } from './BarcodeSettingsDrawer'
import { BarcodeSheetPreviewModal } from './BarcodeSheetPreviewModal'

export interface ProductOption {
  id: string
  name: string
  price: number
  cost_price?: number
  barcode?: string
  stock_quantity?: number
  category?: string
  /** For one size / colour: the product it belongs to, and which variant. `id` is then "productId::variantId". */
  productId?: string
  productName?: string
  variantId?: string
  variantName?: string
}

export interface CreateBarcodeModalProps {
  isOpen: boolean
  onClose: () => void
  products: ProductOption[]
  preselectedProductId?: string
  /** Opened from an inventory row: reuse the product's existing barcode and default the label count to its stock. */
  reprintStock?: boolean
  onSuccess?: () => void
}

export const CreateBarcodeModal: React.FC<CreateBarcodeModalProps> = ({
  isOpen,
  onClose,
  products,
  preselectedProductId,
  reprintStock = false,
  onSuccess,
}) => {

  // Settings
  const [settings, setSettings] = useState<BarcodeSettings>(getStoredBarcodeSettings())
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false)
  const [showSheetPreviewModal, setShowSheetPreviewModal] = useState(false)
  const [updateStock, setUpdateStock] = useState(false)

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showSettingsDrawer && !showSheetPreviewModal) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, showSettingsDrawer, showSheetPreviewModal])

  // Prevent background scrolling when modal is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  // Current Form State (Left Column)
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null)
  const [productSearch, setProductSearch] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)

  const [itemCode, setItemCode] = useState('')
  const [noOfLabels, setNoOfLabels] = useState<string>('1')
  const [header, setHeader] = useState(BRAND_EN)
  const [line1, setLine1] = useState('')
  const [line2, setLine2] = useState('')
  const [line3, setLine3] = useState('Discount: 0%')
  const [line4, setLine4] = useState('')

  // Queue of items to generate (Bottom Table)
  const [queue, setQueue] = useState<BarcodeQueueItem[]>([])
  // Lets item selection read the queue without being re-run each time the queue changes.
  const queueRef = useRef(queue)
  useEffect(() => {
    queueRef.current = queue
  }, [queue])

  // Submission & Status
  const [generating, setGenerating] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Preview SVG Ref
  const previewSvgRef = useRef<SVGSVGElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const allSizes = getAllLabelSizes()
  const currentSizeConfig: LabelSizeConfig =
    allSizes.find((s) => s.id === settings.selectedSizeId) || allSizes[0]

  const isSmall = currentSizeConfig.heightMm <= 25
  const isLarge = currentSizeConfig.heightMm >= 40

  const selectProductItem = useCallback((prod: ProductOption) => {
    setSelectedProduct(prod)
    setProductSearch(prod.name)
    setDropdownOpen(false)

    // Already queued: bring its values back into the fields above, which are the only place to edit it.
    const queued = queueRef.current.find(
      (it) => it.productId === (prod.productId ?? prod.id) && (it.variantId ?? null) === (prod.variantId ?? null)
    )
    if (queued) {
      setItemCode(queued.barcodeValue)
      setNoOfLabels('1')
      setHeader(queued.header)
      setLine1(queued.line1)
      setLine2(queued.line2)
      setLine3(queued.line3)
      setLine4(queued.line4)
      return
    }

    // Set default item code (product barcode or generate new code)
    const code = prod.barcode || generateItemCode()
    setItemCode(code)
    setNoOfLabels('1')
    setLine1(prod.name)
    setLine2(prod.category || '')
    setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${prod.price}`)
  }, [settings.showDiscount])

  // Initialize with preselected product if passed
  const preselectDoneRef = useRef<string | null>(null)
  useEffect(() => {
    if (!preselectedProductId || preselectDoneRef.current === preselectedProductId) return
    const found = products.find((p) => p.id === preselectedProductId)
    if (found) {
      preselectDoneRef.current = preselectedProductId
      selectProductItem(found)
      if (reprintStock) setNoOfLabels(String(Math.max(1, Number(found.stock_quantity ?? 0))))
    }
  }, [preselectedProductId, products, selectProductItem, reprintStock])

  // Handle clicking outside the dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Update live preview SVG with dynamic dimension calculations
  useEffect(() => {
    const codeToRender = (itemCode && itemCode.trim()) || 'BB0000000'

    // Proportional preview dimensions: fit comfortably within preview box
    const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
    const previewWidth = Math.round(currentSizeConfig.widthMm * previewScale)
    const previewHeight = Math.round(currentSizeConfig.heightMm * previewScale)
    const previewBarcodeHeight = Math.max(24, Math.round(previewHeight * 0.4))
    const codeLength = codeToRender.length
    const previewBarcodeWidth = Math.max(
      0.82,
      Math.min(1.85, Math.round(((previewWidth * 0.76) / ((codeLength + 2) * 11 + 2)) * 100) / 100)
    )

    if (previewSvgRef.current) {
      renderBarcodeSvg(previewSvgRef.current, codeToRender, {
        width: previewBarcodeWidth,
        height: previewBarcodeHeight,
        fontSize: Math.max(7, Math.round(previewHeight * 0.08)),
        displayValue: false,
        margin: 0,
      })
    }
  }, [
    itemCode,
    header,
    line1,
    line2,
    line3,
    line4,
    currentSizeConfig.id,
    currentSizeConfig.widthMm,
    currentSizeConfig.heightMm,
  ])

  // Determine if currently selected item / variant already has a barcode assigned
  const assignedBarcode =
    selectedProduct?.barcode && selectedProduct.barcode.trim().length > 0 ? selectedProduct.barcode.trim() : null

  // Reprinting labels for stock already on hand is allowed for the existing code.
  const isBarcodeAlreadyAssigned = Boolean(assignedBarcode) && !(reprintStock && selectedProduct?.id === preselectedProductId)

  // The queue row for the item picked above, if it has already been added.
  const queuedItem = selectedProduct
    ? queue.find(
        (it) =>
          it.productId === (selectedProduct.productId ?? selectedProduct.id) &&
          (it.variantId ?? null) === (selectedProduct.variantId ?? null)
      )
    : undefined

  const handleAssignCode = () => {
    setItemCode(generateItemCode())
  }

  const handleAddToQueue = () => {
    if (!selectedProduct) {
      setStatusMessage({ type: 'error', text: 'Please select an item first' })
      return
    }

    // Check if item already has a barcode assigned in stock management
    if (isBarcodeAlreadyAssigned) {
      setStatusMessage({
        type: 'error',
        text: `Barcode already exists for this item (${assignedBarcode}). Please check in Stock Management.`,
      })
      return
    }

    if (!itemCode.trim()) {
      setStatusMessage({ type: 'error', text: 'Item Code / Barcode is required' })
      return
    }

    const parsedLabels = parseInt(noOfLabels.trim(), 10)
    const finalLabels = !isNaN(parsedLabels) && parsedLabels > 0 ? parsedLabels : 1

    const baseId = selectedProduct.productId ?? selectedProduct.id
    const variantId = selectedProduct.variantId ?? null

    const newItem: BarcodeQueueItem = {
      id: `queue_${Date.now()}_${Math.random()}`,
      productId: baseId,
      productName: selectedProduct.productName ?? selectedProduct.name,
      variantId,
      variantName: selectedProduct.variantName,
      barcodeValue: itemCode.trim().toUpperCase(),
      price: selectedProduct.price,
      costPrice: selectedProduct.cost_price || 0,
      noOfLabels: finalLabels,
      header: header.trim(),
      line1: line1.trim(),
      line2: line2.trim(),
      line3: line3.trim(),
      line4: line4.trim(),
      selected: true,
    }

    // A second add of the same item updates its row (and keeps its tick) instead of duplicating it.
    setQueue((prev) =>
      queuedItem
        ? prev.map((it) => (it.id === queuedItem.id ? { ...newItem, id: it.id, selected: it.selected } : it))
        : [...prev, newItem]
    )
    // The count at the top starts again at 1 for the next entry.
    setNoOfLabels('1')
    setStatusMessage(null)
  }

  const handleUpdateQueueItem = (
    id: string,
    field: keyof BarcodeQueueItem,
    value: string | number | boolean
  ) => {
    setQueue((prev) =>
      prev.map((it) => (it.id === id ? { ...it, [field]: value } : it))
    )
  }

  const handleToggleSelectAll = (checked: boolean) => {
    setQueue((prev) => prev.map((it) => ({ ...it, selected: checked })))
  }

  const totalLabelsNeeded = queue
    .filter((it) => it.selected)
    .reduce((sum, it) => sum + (it.noOfLabels || 0), 0)

  const handleGenerateAndCommitStock = async () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) {
      setStatusMessage({ type: 'error', text: 'Please add and select at least one item to generate barcodes' })
      return
    }

    setGenerating(true)
    setStatusMessage(null)

    try {
      const res = await assignBarcodes(
        selectedItems.map((item) => ({
          productId: item.productId,
          variantId: item.variantId ?? null,
          barcode: item.barcodeValue,
          addStock: updateStock ? item.noOfLabels : 0,
          labels: item.noOfLabels,
        }))
      )
      if (!res.success) throw new Error(res.error || 'Failed to save barcodes')

      setStatusMessage({
        type: 'success',
        text: `Successfully generated barcodes for ${selectedItems.length} items (${totalLabelsNeeded} labels)${updateStock ? ' and updated stock' : ''}!`,
      })

      onSuccess?.()
      setShowSheetPreviewModal(true)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to receive stock with barcodes'
      setStatusMessage({ type: 'error', text: msg })
    } finally {
      setGenerating(false)
    }
  }

  // Filter products for searchable dropdown
  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    (p.barcode && p.barcode.toLowerCase().includes(productSearch.toLowerCase()))
  )

  const printQueueDirectly = () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) return

    try {
      // Build printable HTML sheet for thermal / regular printer
      const iframe = document.createElement('iframe')
      iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;'
      iframe.setAttribute('aria-hidden', 'true')
      iframe.setAttribute('tabindex', '-1')
      iframe.setAttribute('data-gramm', 'false')
      iframe.setAttribute('data-gramm_editor', 'false')
      iframe.setAttribute('data-enable-grammarly', 'false')
      iframe.setAttribute('spellcheck', 'false')
      document.body.appendChild(iframe)

      const doc = iframe.contentWindow?.document
      if (!doc) {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
        return
      }

    const isThermal = settings.printerType === 'label'
    const isSmall = currentSizeConfig.heightMm <= 25
    const isLarge = currentSizeConfig.heightMm >= 40

    // Proportional barcode sizing preventing detail overlaps
    const barcodeHeightPx = Math.max(16, Math.round(currentSizeConfig.heightMm * 0.32 * 3.7795))
    const printableWidthPx = Math.max(30, (currentSizeConfig.widthMm - 4) * 3.7795)
    const barcodeBarWidth = Math.max(0.80, Math.min(1.70, Math.round((printableWidthPx / 120) * 100) / 100))
    const barcodeFontSize = Math.max(6, Math.min(9.5, Math.round(currentSizeConfig.heightMm * 0.20 * 10) / 10))

    const headerFontSize = isSmall ? '7pt' : isLarge ? '10.5pt' : '8.5pt'
    const titleFontSize = isSmall ? '6pt' : isLarge ? '9pt' : '7.5pt'
    const tagFontSize = isSmall ? '5.5pt' : isLarge ? '8.5pt' : '7pt'
    const priceFontSize = isSmall ? '8pt' : isLarge ? '12pt' : '9.5pt'
    const stickerPadding = isSmall ? '0.6mm 1.2mm' : '1.0mm 1.6mm'

    const esc = (t: string) =>
      t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

    // Generate individual sticker cards HTML with pre-rendered SVGs
    const allStickers: string[] = []
    selectedItems.forEach((item) => {
      const count = Math.max(1, item.noOfLabels)
      const fullTitle = `${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`
      const svgMarkup = generateBarcodeSvgString(item.barcodeValue, {
        width: barcodeBarWidth,
        height: barcodeHeightPx,
        fontSize: barcodeFontSize,
        font: 'Arial, sans-serif',
        margin: 0,
        textMargin: 1.5,
        displayValue: true,
      })
      for (let i = 0; i < count; i++) {
        // Print exactly what is in the queue row's boxes (header, line 1-4), as edited.
        const header = esc(item.header.trim() || BRAND_EN)
        const title = esc(item.line1.trim() || fullTitle)
        const tag = esc(item.line2.trim())
        const price = esc(item.line3.trim() || `₹${item.price}`)
        const extra = esc(item.line4.trim())
        const showFooter = Boolean(tag) || settings.showSalePrice
        allStickers.push(`
          <div class="label-sticker">
            ${settings.showCompanyName ? `<div class="header">${header}</div>` : ''}
            ${settings.showItemName ? `<div class="prod-title">${title}</div>` : ''}
            <div class="barcode-box">
              ${svgMarkup}
            </div>
            ${showFooter ? `<div class="footer${tag && settings.showSalePrice ? '' : ' single'}">
              ${tag ? `<span class="tag">${tag}</span>` : ''}
              ${settings.showSalePrice ? `<span class="price">${price}</span>` : ''}
            </div>` : ''}
            ${extra ? `<div class="extra">${extra}</div>` : ''}
          </div>
        `)
      }
    })

    let bodyContent = ''
    // How many labels sit side-by-side across the physical roll/sheet width.
    // A roll printer fed with a "2-up" / "3-up" die-cut roll MUST receive a page
    // that is the full physical width (all columns), not a single label's width —
    // otherwise the printer anchors the narrow page to one side of the roll and
    // the other column(s) print blank.
    const columns = isThermal ? Math.max(1, currentSizeConfig.labelsPerRow || 1) : 1
    const gapMm = currentSizeConfig.horizontalGapMm || 0
    // Page = one full roll row: all labels across + the blank die-cut space below the row
    const rowGapMm = isThermal ? currentSizeConfig.verticalGapMm || 0 : 0
    const pageHeightMm = currentSizeConfig.heightMm + rowGapMm

    if (isThermal) {
      const rows: string[] = []
      for (let i = 0; i < allStickers.length; i += columns) {
        const rowStickers = allStickers.slice(i, i + columns)
        rows.push(`<div class="sticker-row">${rowStickers.join('')}</div>`)
      }
      bodyContent = rows.join('')
    } else {
      // Regular A4 printer container
      bodyContent = `
        <div class="a4-container">
          ${allStickers.join('')}
        </div>
      `
    }

    doc.open()
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${BRAND_EN} Barcode Labels</title>
          <style>
            @page {
              ${
                isThermal
                  ? `size: ${(currentSizeConfig.widthMm * columns + gapMm * (columns - 1)).toFixed(2)}mm ${pageHeightMm.toFixed(2)}mm; margin: 0mm !important; marks: none !important;`
                  : `size: A4 portrait; margin: 10mm !important;`
              }
            }
            * {
              box-sizing: border-box;
              margin: 0;
              padding: 0;
            }
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .a4-container {
              display: flex;
              flex-wrap: wrap;
              align-content: flex-start;
              gap: 3mm 4mm;
            }
            .sticker-row {
              display: flex;
              flex-direction: row;
              align-items: flex-start;
              gap: ${gapMm}mm;
              width: ${(currentSizeConfig.widthMm * columns + gapMm * (columns - 1)).toFixed(2)}mm;
              ${isThermal ? `height: ${pageHeightMm.toFixed(2)}mm; overflow: hidden; justify-content: flex-start;` : ''}
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .sticker-row + .sticker-row {
              ${isThermal ? 'break-before: page !important; page-break-before: always !important;' : ''}
            }
            .label-sticker {
              width: ${currentSizeConfig.widthMm}mm !important;
              height: ${currentSizeConfig.heightMm}mm !important;
              max-width: ${currentSizeConfig.widthMm}mm !important;
              max-height: ${currentSizeConfig.heightMm}mm !important;
              box-sizing: border-box;
              padding: ${stickerPadding};
              display: flex;
              flex-direction: column;
              justify-content: space-between;
              align-items: center;
              text-align: center;
              overflow: hidden;
              flex-shrink: 0;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
              background: #fff;
              ${!isThermal ? 'border: 0.2mm dashed #bbb;' : ''}
            }
            .header {
              font-size: ${headerFontSize};
              font-weight: 900;
              letter-spacing: 0.3px;
              text-transform: uppercase;
              line-height: 1.1;
              color: #000;
              flex-shrink: 0;
            }
            .prod-title {
              font-size: ${titleFontSize};
              font-weight: 700;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
              max-width: 98%;
              margin-top: 0.3mm;
              color: #111;
              line-height: 1.1;
            }
            .barcode-box {
              width: 100%;
              flex: 1;
              min-height: 0;
              display: flex;
              justify-content: center;
              align-items: center;
              margin: 0.4mm 0;
              overflow: hidden;
            }
            .barcode-box svg {
              display: block;
              margin: 0 auto;
              max-width: 98%;
              max-height: 100%;
              width: auto;
              height: auto;
            }
            .footer {
              width: 100%;
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-top: 0.6pt solid #000;
              padding-top: 0.5mm;
              line-height: 1;
              flex-shrink: 0;
            }
            .footer.single {
              justify-content: center;
            }
            .extra {
              font-size: ${tagFontSize};
              font-weight: 600;
              color: #444;
              line-height: 1.1;
              margin-top: 0.3mm;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
              max-width: 98%;
              flex-shrink: 0;
            }
            .tag {
              font-size: ${tagFontSize};
              font-weight: 700;
              color: #444;
              min-width: 0;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
              margin-right: 1mm;
            }
            .price {
              font-size: ${priceFontSize};
              font-weight: 900;
              white-space: nowrap;
              flex-shrink: 0;
              color: #000;
            }
          </style>
        </head>
        <body data-gramm="false">
          ${bodyContent}
        </body>
      </html>
    `)
    doc.close()

    const cleanup = () => {
      try {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
      } catch {}
    }

    setTimeout(() => {
      try {
        if (iframe.contentWindow) {
          iframe.contentWindow.onbeforeunload = null
          iframe.contentWindow.onunload = null
          iframe.contentWindow.onafterprint = cleanup
          iframe.contentWindow.focus()
          iframe.contentWindow.print()
        }
      } catch (err) {
        console.warn('[CreateBarcodeModal] Print error:', err)
      } finally {
        setTimeout(cleanup, 2500)
      }
    }, 200)
  } catch (err) {
    console.warn('[CreateBarcodeModal] Failed to execute print:', err)
  }
}

  if (!isOpen) return null

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overflow-hidden animate-in fade-in duration-150">
        <div className="absolute inset-0" onClick={onClose} />
        <div className="relative z-10 bg-white w-full max-w-6xl h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[94vh] rounded-none sm:rounded-2xl border-0 sm:border border-black/10 shadow-2xl overflow-hidden flex flex-col">
          {/* TOP BAR */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 border-b border-black/10 bg-white shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black shadow-md shadow-[#2F6FED]/20">
                <ScanBarcode size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-black tracking-tight text-black leading-tight">Barcode Generator</h2>
                <p className="text-[10px] font-semibold text-black/45 truncate">Design, queue and print product labels</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="hidden sm:flex items-center gap-2 rounded-full border border-[#2F6FED]/50 bg-[#EEF4FF] pl-1.5 pr-3 py-1 text-[10px] font-black uppercase tracking-wider text-[#1E3A8A] hover:bg-[#DCE7FD] transition-colors cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#1D4ED8]"><Printer size={12} /></span>
                {settings.printerType === 'label' ? 'Label Printer' : 'A4 Printer'}
                <span className="h-3 w-px bg-[#1D4ED8]/30" />
                {currentSizeConfig.widthMm}×{currentSizeConfig.heightMm} mm
              </button>
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-[#EEF4FF] hover:border-[#2F6FED] flex items-center justify-center text-[#1D4ED8] transition-colors cursor-pointer"
              >
                <Settings size={16} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-[#1D4ED8] hover:text-white flex items-center justify-center text-black transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Status Message */}
          {statusMessage && (
            <div
              className={`px-6 py-2.5 flex items-center justify-between text-xs font-medium ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-b border-emerald-200'
                  : 'bg-red-50 text-red-800 border-b border-red-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {statusMessage.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
                <span>{statusMessage.text}</span>
              </div>
              <button
                onClick={() => setStatusMessage(null)}
                className="text-gray-500 hover:text-black font-semibold cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* WORKSPACE */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#F7F9FE]">
            <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-0 lg:min-h-full">
              {/* LEFT: PREVIEW STUDIO */}
              <aside className="border-b lg:border-b-0 lg:border-r border-[#2F6FED]/25 bg-gradient-to-b from-[#EEF4FF] via-[#FDF9EF] to-white p-4 sm:p-5">
                <div className="lg:sticky lg:top-0 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#1E3A8A]">Live Label</p>
                    <span className="rounded-full border border-[#2F6FED]/50 bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#1E3A8A]">
                      {currentSizeConfig.widthMm} × {currentSizeConfig.heightMm} mm
                    </span>
                  </div>

                  <div
                    className="relative flex min-h-[230px] flex-col items-center justify-center rounded-2xl border border-[#2F6FED]/40 bg-white p-4"
                    style={{ backgroundImage: 'radial-gradient(rgba(168,132,38,0.18) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
                  >
                    {(() => {
                      const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
                      const previewWidthPx = Math.max(140, Math.round(currentSizeConfig.widthMm * previewScale))
                      const previewHeightPx = Math.max(90, Math.round(currentSizeConfig.heightMm * previewScale))
                      // Fit everything inside the label: text lines first, the barcode gets the height left.
                      const padY = Math.max(6, Math.round(previewHeightPx * 0.06))
                      const padX = Math.max(8, Math.round(previewWidthPx * 0.05))
                      const fs = (k: number, min: number) => Math.max(min, Math.round(previewHeightPx * k))
                      const lines: { key: string; text: string; size: number; cls: string }[] = []
                      if (settings.showCompanyName)
                        lines.push({ key: 'h', text: header || BRAND_EN, size: fs(0.075, 8), cls: 'font-black uppercase tracking-[0.06em] text-black' })
                      const codeLine = { key: 'c', text: itemCode || 'BB0000000', size: fs(0.068, 7), cls: 'font-semibold tracking-[0.18em] text-black/80' }
                      const below: { key: string; text: string; size: number; cls: string }[] = []
                      if (settings.showItemName)
                        below.push({ key: 'n', text: line1 || selectedProduct?.name || 'Item Name', size: fs(0.075, 7.5), cls: 'font-bold text-black' })
                      if (line2) below.push({ key: 'l2', text: line2, size: fs(0.066, 7), cls: 'font-semibold text-black/60' })
                      if (settings.showSalePrice)
                        below.push({ key: 'p', text: line3 || (settings.showDiscount ? 'Discount: 0%' : 'Price: ₹0'), size: fs(0.08, 8), cls: 'font-black text-black' })
                      if (line4) below.push({ key: 'l4', text: line4, size: fs(0.062, 6.5), cls: 'font-medium text-black/55' })
                      const lineH = (l: { size: number }) => Math.ceil(l.size * 1.2)
                      const gap = Math.max(1, Math.round(previewHeightPx * 0.012))
                      const textH = [...lines, codeLine, ...below].reduce((a, l) => a + lineH(l), 0)
                      const gapsH = gap * (lines.length + below.length + 1) + 4
                      const barH = Math.max(18, previewHeightPx - padY * 2 - textH - gapsH)
                      const renderLine = (l: { key: string; text: string; size: number; cls: string }) => (
                        <span
                          className={`block w-full truncate text-center ${l.cls}`}
                          style={{ fontSize: `${l.size}px`, lineHeight: `${lineH(l)}px`, height: `${lineH(l)}px` }}
                        >
                          {l.text}
                        </span>
                      )

                      return (
                        <div
                          className="bg-white border border-black/10 rounded-lg shadow-[0_12px_30px_-12px_rgba(138,106,30,0.45)] flex flex-col items-center justify-center overflow-hidden"
                          style={{
                            width: `${previewWidthPx}px`,
                            height: `${previewHeightPx}px`,
                            padding: `${padY}px ${padX}px`,
                            gap: `${gap}px`,
                            boxSizing: 'border-box',
                          }}
                        >
                          {lines.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}

                          <div className="flex w-full flex-col items-center" style={{ marginTop: 2 }}>
                            <div className="flex w-full items-center justify-center overflow-hidden" style={{ height: `${barH}px` }}>
                              <svg ref={previewSvgRef} className="block" preserveAspectRatio="none" style={{ width: '88%', height: `${barH}px` }} />
                            </div>
                            {renderLine(codeLine)}
                          </div>

                          <div className="flex w-full flex-col items-center" style={{ gap: `${gap}px`, marginTop: 2 }}>
                            {below.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}
                          </div>
                        </div>
                      )
                    })()}
                    <p className="mt-3 text-center text-[10px] font-semibold text-black/45">
                      {settings.printerType === 'label'
                        ? `Thermal roll · ${(currentSizeConfig.labelsPerRow || 1) > 1 ? `${currentSizeConfig.labelsPerRow} labels per row` : '1 label per row'}`
                        : 'Regular printer · A4 sheet layout'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ['Labels', String(Math.max(0, parseInt(noOfLabels || '0', 10) || 0))],
                      ['In Queue', String(queue.length)],
                      ['To Print', String(totalLabelsNeeded)],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-black/10 bg-white py-2">
                        <p className="text-base font-black text-black leading-none">{v}</p>
                        <p className="mt-1 text-[8.5px] font-black uppercase tracking-wider text-[#1D4ED8]">{k}</p>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddToQueue}
                    className={`w-full py-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      isBarcodeAlreadyAssigned
                        ? 'bg-[#FEF3C7] border-[#F59E0B]/40 text-[#92400E] cursor-not-allowed'
                        : 'bg-gradient-to-r from-[#1D4ED8] via-[#2F6FED] to-[#1D4ED8] border-[#2F6FED] text-black hover:brightness-110 shadow-lg shadow-[#2F6FED]/30'
                    }`}
                  >
                    <Plus size={15} /> {isBarcodeAlreadyAssigned ? 'Barcode Already Exists' : 'Add to Print Queue'}
                  </button>
                </div>
              </aside>

              {/* RIGHT: FORM + QUEUE */}
              <div className="p-4 sm:p-5 space-y-4 min-w-0">
                {/* PRODUCT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <Package size={14} className="text-[#1D4ED8]" /> Product
                    </h3>
                    {selectedProduct && (
                      <span className="truncate rounded-full bg-[#EEF4FF] px-2.5 py-0.5 text-[10px] font-black text-[#1E3A8A]">
                        {selectedProduct.name}
                      </span>
                    )}
                  </div>
                  {/* Duplicate Barcode Alert Warning Banner */}
                  {isBarcodeAlreadyAssigned && (
                    <div className="p-3 bg-red-50 border-2 border-red-300 rounded-xl flex items-start gap-2.5 text-xs text-red-900 font-medium animate-in fade-in duration-150">
                      <AlertCircle size={18} className="text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>Barcode already exists for this item:</span>
                          <span className="font-mono bg-white px-2 py-0.5 rounded border border-red-300 text-red-950 font-semibold">
                            {assignedBarcode}
                          </span>
                        </div>
                        <p className="text-[11px] text-red-700 font-semibold mt-1">
                          Barcode already exists. Please check in Stock Management to view, print, or manage this SKU.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 first:mt-0">
                    <div className="relative" ref={dropdownRef}>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Name <span className="text-red-500">*</span>
                      </label>
                      <div
                        onClick={() => setDropdownOpen(true)}
                        className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white flex items-center justify-between cursor-pointer focus-within:border-[#2F6FED] focus-within:ring-2 focus-within:ring-[#2F6FED]/20"
                      >
                        <input
                          id="barcode-product-search"
                          name="productSearch"
                          type="text"
                          placeholder="Enter / Select Item Name"
                          value={productSearch}
                          onChange={(e) => {
                            setProductSearch(e.target.value)
                            setDropdownOpen(true)
                          }}
                          className="w-full text-xs font-semibold text-black bg-transparent outline-none placeholder:font-medium placeholder:text-gray-400"
                        />
                        <ChevronDown size={14} className="text-gray-400 shrink-0" />
                      </div>

                      {/* Dropdown Menu with Visual Markers */}
                      {dropdownOpen && (
                        <div className="absolute left-0 top-full mt-1 w-full sm:w-[420px] bg-white rounded-2xl border border-gray-300 shadow-2xl z-50 overflow-hidden animate-in fade-in duration-100">
                          {/* Product Items List */}
                          <div className="max-h-60 overflow-y-auto divide-y divide-gray-100">
                            {filteredProducts.length === 0 ? (
                              <div className="p-4 text-xs text-gray-400 text-center font-medium">
                                No matching products found.
                              </div>
                            ) : (
                              filteredProducts.map((p) => {
                                const hasExistingBarcode = Boolean(p.barcode && p.barcode.trim().length > 0)
                                return (
                                  <div
                                    key={p.id}
                                    onClick={() => selectProductItem(p)}
                                    className="p-2.5 hover:bg-[#FAFAFA] cursor-pointer flex items-center justify-between text-xs transition-colors"
                                  >
                                    <div className="min-w-0 pr-2">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p className="font-medium text-gray-900 truncate">
                                          {p.name}
                                        </p>
                                        {hasExistingBarcode ? (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                                            Barcode: {p.barcode}
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                            No Barcode
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-gray-400 font-mono mt-0.5">
                                        {p.category || 'General'}
                                      </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <span className="font-semibold text-gray-900">₹{p.price}</span>
                                      <span className="block text-[10px] text-gray-500 font-semibold">
                                        Stock: {p.stock_quantity ?? 0}
                                      </span>
                                    </div>
                                  </div>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="barcode-item-code" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Code <span className="text-red-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="barcode-item-code"
                          name="itemCode"
                          type="text"
                          required
                          placeholder="Enter Item Code"
                          value={itemCode}
                          onChange={(e) => setItemCode(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/20"
                        />
                        <button
                          type="button"
                          onClick={handleAssignCode}
                          className="shrink-0 px-3.5 h-10 rounded-xl border border-[#2F6FED] bg-[#EEF4FF] text-[10px] font-black uppercase tracking-wider text-[#1E3A8A] hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
                        >
                          Assign Code
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                {/* LABEL TEXT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <h3 className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                    <Type size={14} className="text-[#1D4ED8]" /> Label Text
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-3">
                    <div>
                      <label htmlFor="barcode-no-of-labels" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        No of Labels <span className="text-red-500">*</span>
                      </label>
                      <div className="flex h-10 items-center rounded-xl border border-black/10 bg-white focus-within:border-[#2F6FED] focus-within:ring-2 focus-within:ring-[#2F6FED]/20">
                        <button type="button" aria-label="Fewer labels" onClick={() => setNoOfLabels(String(Math.max(1, (parseInt(noOfLabels || '0', 10) || 0) - 1)))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-[#1D4ED8] cursor-pointer"><Minus size={13} /></button>
                        <input
                          id="barcode-no-of-labels"
                          name="noOfLabels"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="1"
                          value={noOfLabels}
                          onChange={(e) => setNoOfLabels(e.target.value.replace(/[^0-9]/g, ''))}
                          className="w-full min-w-0 bg-transparent text-center text-sm font-black text-black outline-none"
                        />
                        <button type="button" aria-label="More labels" onClick={() => setNoOfLabels(String((parseInt(noOfLabels || '0', 10) || 0) + 1))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-[#1D4ED8] cursor-pointer"><Plus size={13} /></button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="barcode-header" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Header</label>
                      <input id="barcode-header" name="barcodeHeader" type="text" placeholder="Enter Header" value={header} onChange={(e) => setHeader(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/20" />
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      ['line1', 'Line 1', line1, setLine1],
                      ['line2', 'Line 2', line2, setLine2],
                      ['line3', 'Line 3', line3, setLine3],
                      ['line4', 'Line 4', line4, setLine4],
                    ] as const).map(([id, label, value, setter]) => (
                      <div key={id}>
                        <label htmlFor={`barcode-${id}`} className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">{label}</label>
                        <input id={`barcode-${id}`} name={id} type="text" placeholder={`Enter ${label}`} value={value} onChange={(e) => setter(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#2F6FED] focus:ring-2 focus:ring-[#2F6FED]/20" />
                      </div>
                    ))}
                  </div>
                </section>

                {/* PRINT QUEUE */}
                <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-black/10 px-4 py-3">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <ListChecks size={14} className="text-[#1D4ED8]" /> Print Queue
                      <span className="rounded-full bg-[#EEF4FF] px-2 py-0.5 text-[10px] text-[#1E3A8A]">{queue.length}</span>
                    </h3>
                    {queue.length > 0 && (
                      <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-black/60 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={queue.every((it) => it.selected)}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          className="accent-[#1D4ED8] w-3.5 h-3.5 cursor-pointer"
                        />
                        Select all
                      </label>
                    )}
                  </div>

                  {queue.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-dashed border-[#2F6FED]/70 bg-[#EEF4FF] text-[#1D4ED8]">
                        <Sparkles size={20} />
                      </div>
                      <p className="text-xs font-black text-black">Your print queue is empty</p>
                      <p className="mt-1 text-[11px] text-black/45">Pick a product, set the label count and tap &ldquo;Add to Print Queue&rdquo;.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-black/5">
                      {queue.map((item) => (
                        <div key={item.id} className={`p-3.5 transition-colors ${item.selected ? 'bg-white' : 'bg-black/[0.02] opacity-70'}`}>
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) => handleUpdateQueueItem(item.id, 'selected', e.target.checked)}
                              className="accent-[#1D4ED8] w-4 h-4 shrink-0 cursor-pointer"
                            />
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#EEF4FF] text-[11px] font-black text-[#1E3A8A]">
                              {item.productName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-black text-black">{item.productName}</p>
                              <p className="truncate font-mono text-[10px] text-black/45">
                                {item.barcodeValue} {item.variantName ? `· ${item.variantName}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="hidden sm:inline text-[9px] font-black uppercase tracking-wider text-black/40">Labels</span>
                              <span className="flex w-14 h-8 items-center justify-center rounded-lg border border-[#2F6FED]/50 bg-[#EEF4FF] text-xs font-black text-black">
                                {item.noOfLabels}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2.5 grid grid-cols-2 gap-2 pl-7 sm:grid-cols-5">
                            {(['header', 'line1', 'line2', 'line3', 'line4'] as const).map((k) => (
                              <span
                                key={k}
                                title={item[k] || undefined}
                                className={`flex h-8 min-w-0 items-center rounded-lg border border-black/5 bg-black/[0.03] px-2 text-[11px] font-semibold select-none ${item[k] ? 'text-black' : 'text-black/30'}`}
                              >
                                <span className="truncate">{item[k] || (k === 'header' ? 'Header' : `Line ${k.slice(-1)}`)}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {queue.length > 0 && (
                    <div className="flex items-center justify-between border-t border-[#2F6FED]/30 bg-[#EEF4FF] px-4 py-2.5 text-[11px] font-bold text-[#1E3A8A]">
                      <span className="flex items-center gap-1.5"><Info size={14} /> {totalLabelsNeeded} labels needed</span>
                      <span>{queue.filter((i) => i.selected).length} of {queue.length} selected</span>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>

          {/* MODAL FOOTER matching Screenshot 195637 */}
          <div className="px-2.5 py-2 sm:px-6 sm:py-3.5 border-t border-black/10 bg-white flex items-center justify-between shrink-0 gap-1.5 sm:gap-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <label className="flex items-center gap-1 sm:gap-1.5 mr-0.5 sm:mr-2 cursor-pointer" title="Check this to automatically increase stock by the number of labels printed.">
                <input
                  type="checkbox"
                  checked={updateStock}
                  onChange={(e) => setUpdateStock(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-shop focus:ring-[#2F6FED] cursor-pointer"
                />
                <span className="text-[11px] font-medium text-gray-700 select-none hidden sm:inline">
                  Update Stock
                </span>
                <span className="text-[10px] font-medium text-gray-700 select-none sm:hidden">
                  Stock+
                </span>
              </label>

              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSheetPreviewModal(true)}
                  className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border-2 border-[#1D4ED8] bg-white text-[#1D4ED8] text-[11px] font-black uppercase tracking-wider hover:bg-[#1D4ED8]/10 transition-all cursor-pointer shrink-0"
                >
                  Preview
                </button>
              )}

              <button
                type="button"
                onClick={handleGenerateAndCommitStock}
                disabled={generating || queue.filter((it) => it.selected).length === 0}
                className="px-2.5 py-1.5 sm:px-6 sm:py-2.5 rounded-xl bg-gradient-to-r from-[#1D4ED8] via-[#2F6FED] to-[#1D4ED8] border border-[#2F6FED] text-black text-[11px] font-black uppercase tracking-wider hover:brightness-110 transition-all shadow-md shadow-[#2F6FED]/30 flex items-center gap-1 sm:gap-2 cursor-pointer disabled:opacity-50 text-center justify-center shrink-0"
              >
                {generating ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-black/30 border-t-black rounded-full animate-spin inline-block" />
                    <span className="hidden sm:inline">Generating...</span>
                    <span className="sm:hidden">Gen...</span>
                  </>
                ) : (
                  <>
                    <Printer size={14} className="shrink-0" />
                    <span className="hidden sm:inline">Generate &amp; Print ({totalLabelsNeeded})</span>
                    <span className="sm:hidden">Print ({totalLabelsNeeded})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Barcode Settings Drawer */}
      {showSettingsDrawer && (
        <BarcodeSettingsDrawer
          isOpen={showSettingsDrawer}
          onClose={() => setShowSettingsDrawer(false)}
          settings={settings}
          onUpdateSettings={(newSettings) => setSettings(newSettings)}
        />
      )}

      {/* Multi-Label Sheet Preview Modal */}
      {showSheetPreviewModal && (
        <BarcodeSheetPreviewModal
          isOpen={showSheetPreviewModal}
          onClose={() => setShowSheetPreviewModal(false)}
          items={queue}
          sizeConfig={currentSizeConfig}
          onPrint={printQueueDirectly}
        />
      )}
    </>,
    document.body
  )
}
