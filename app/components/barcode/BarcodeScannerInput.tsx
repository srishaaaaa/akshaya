'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Camera, X, AlertCircle, Sparkles, ScanLine, SwitchCamera } from 'lucide-react'
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser'
import { lookupBarcode, type ScannedProduct } from '@/app/pos/barcodeActions'
import { BRAND_EN } from '@/lib/brand'
import { normalizeBarcode } from '@/lib/barcode'

export type ScannedItemPayload = ScannedProduct

export interface BarcodeScannerInputProps {
  onItemScanned: (item: ScannedItemPayload) => void
  disabled?: boolean
  /** A code scanned while another tab was open; processed once, then onExternalCodeHandled is called. */
  externalCode?: string | null
  onExternalCodeHandled?: () => void
}

export const BarcodeScannerInput: React.FC<BarcodeScannerInputProps> = ({
  onItemScanned,
  disabled = false,
  externalCode,
  onExternalCodeHandled,
}) => {
  const [manualCode, setManualCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [lastScannedName, setLastScannedName] = useState('')

  // Camera scanner state
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([])
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const readerRef = useRef<BrowserMultiFormatReader | null>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const activeStreamRef = useRef<MediaStream | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Explicit camera stop helper ensuring ALL camera hardware resources & tracks are released
  const stopCamera = useCallback(() => {
    if (controlsRef.current) {
      try {
        controlsRef.current.stop()
      } catch (e) {
        console.warn('Could not stop ZXing scanner controls:', e)
      }
      controlsRef.current = null
    }

    if (activeStreamRef.current) {
      try {
        activeStreamRef.current.getTracks().forEach((track) => {
          track.stop()
          track.enabled = false
        })
      } catch (e) {
        console.warn('Could not stop active stream tracks:', e)
      }
      activeStreamRef.current = null
    }

    if (videoRef.current && videoRef.current.srcObject) {
      try {
        const stream = videoRef.current.srcObject as MediaStream
        stream.getTracks().forEach((track) => {
          track.stop()
          track.enabled = false
        })
        videoRef.current.srcObject = null
      } catch (e) {
        console.warn('Could not stop video element stream:', e)
      }
    }

    if (readerRef.current) {
      readerRef.current = null
    }
  }, [])

  const handleCloseCamera = useCallback(() => {
    stopCamera()
    setIsCameraOpen(false)
  }, [stopCamera])

  // Hardware Scanner buffer (tracking keystroke timing)
  const bufferRef = useRef<{ code: string; lastTime: number; targetInput: HTMLInputElement | HTMLTextAreaElement | null }>({
    code: '',
    lastTime: 0,
    targetInput: null,
  })

  // Audio Beep generator via Web Audio API
  const playBeep = (isSuccess = true) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()

      osc.type = isSuccess ? 'sine' : 'square'
      osc.frequency.setValueAtTime(isSuccess ? 1800 : 300, ctx.currentTime)
      gain.gain.setValueAtTime(0.15, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + (isSuccess ? 0.08 : 0.25))

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + (isSuccess ? 0.08 : 0.25))
    } catch {
      // Audio context might be restricted before first user interaction
    }
  }

  // Handle scanned barcode lookup
  const processBarcode = useCallback(async (barcodeVal: string) => {
    const clean = normalizeBarcode(barcodeVal)
    if (!clean) return

    setLoading(true)
    setErrorMsg('')

    try {
      const payload = await lookupBarcode(clean)

      if (!payload) {
        playBeep(false)
        setErrorMsg(`Barcode "${clean}" not recognized in ${BRAND_EN} catalog`)
        return
      }

      playBeep(true)
      setLastScannedName(payload.product_name)
      onItemScanned(payload)
      setManualCode('')

      setTimeout(() => setLastScannedName(''), 3500)
    } catch (err) {
      console.error('Barcode lookup failed:', err)
      playBeep(false)
      setErrorMsg((err as Error).message || 'Failed to scan barcode')
    } finally {
      setLoading(false)
    }
  }, [onItemScanned])

  // Non-Blocking HID Keystroke Interceptor
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const now = Date.now()
      const diff = now - bufferRef.current.lastTime
      const target = e.target as HTMLElement
      const isInputField = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if (e.key === 'Enter') {
        const buffered = bufferRef.current.code
        // If rapid keystrokes (< 45ms average) accumulated >= 4 characters
        if (buffered.length >= 4 && diff < 150) {
          e.preventDefault()
          e.stopPropagation()

          // If the cashier was focused in an input field, strip the injected barcode text from that field
          if (isInputField && bufferRef.current.targetInput) {
            const inputEl = bufferRef.current.targetInput
            if (inputEl.value && inputEl.value.endsWith(buffered)) {
              inputEl.value = inputEl.value.slice(0, -buffered.length)
              // Dispatch input event so React state updates
              inputEl.dispatchEvent(new Event('input', { bubbles: true }))
            }
          }

          bufferRef.current = { code: '', lastTime: 0, targetInput: null }
          void processBarcode(buffered)
          return
        }

        bufferRef.current = { code: '', lastTime: 0, targetInput: null }
        return
      }

      // Printable single character
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (diff > 45) {
          // Slow typing cadence (human typing): start fresh buffer
          bufferRef.current = {
            code: e.key,
            lastTime: now,
            targetInput: isInputField ? (target as HTMLInputElement | HTMLTextAreaElement) : null,
          }
        } else {
          // Rapid typing cadence (< 45ms): hardware barcode scanner burst
          bufferRef.current.code += e.key
          bufferRef.current.lastTime = now
          if (isInputField) {
            bufferRef.current.targetInput = target as HTMLInputElement | HTMLTextAreaElement
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [processBarcode])

  // Code handed over from another tab via the "Go to Billing" dialog
  useEffect(() => {
    if (!externalCode) return
    void processBarcode(externalCode)
    onExternalCodeHandled?.()
  }, [externalCode, processBarcode, onExternalCodeHandled])

  // Touch Device Detection Helper
  const isTouchDevice = () => {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0
  }

  // Handle Input Bar Click on Touch Devices
  const handleInputBarClick = () => {
    if (isTouchDevice()) {
      setIsCameraOpen(true)
    }
  }

  // Camera scanner lifecycle & decoding
  useEffect(() => {
    if (!isCameraOpen) {
      stopCamera()
      return
    }

    const videoElement = videoRef.current
    if (!videoElement) return

    let isMounted = true
    const reader = new BrowserMultiFormatReader()
    readerRef.current = reader

    // Enumerate devices in the background for camera picker without disrupting current stream
    BrowserMultiFormatReader.listVideoInputDevices()
      .then((devices) => {
        if (!isMounted) return
        setVideoDevices(devices)
        if (devices.length > 0 && !selectedDeviceId) {
          const backCam = devices.find((d) =>
            d.label.toLowerCase().includes('back') ||
            d.label.toLowerCase().includes('rear') ||
            d.label.toLowerCase().includes('environment')
          )
          // Store without immediately re-triggering if default stream is fine
          if (backCam) {
            setSelectedDeviceId(backCam.deviceId)
          }
        }
      })
      .catch((err) => {
        console.warn('Could not enumerate cameras:', err)
      })

    // Start decoding immediately using selected device or default environment camera
    const decodePromise = reader.decodeFromVideoDevice(
      selectedDeviceId || undefined,
      videoElement,
      (result, _err) => {
        if (!isMounted) return
        if (result) {
          const text = result.getText()
          if (text) {
            stopCamera()
            setIsCameraOpen(false)
            void processBarcode(text)
          }
        }
      }
    )

    decodePromise
      .then((controls) => {
        if (!isMounted) {
          controls.stop()
        } else {
          controlsRef.current = controls
          if (videoElement.srcObject) {
            activeStreamRef.current = videoElement.srcObject as MediaStream
          }
        }
      })
      .catch((err) => {
        if (!isMounted) return
        console.error('Camera barcode reader error:', err)
        setErrorMsg('Camera access denied or unavailable')
      })

    return () => {
      isMounted = false
      stopCamera()
    }
  }, [isCameraOpen, selectedDeviceId, processBarcode, stopCamera])

  // Listen for Escape key to close camera
  useEffect(() => {
    if (!isCameraOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseCamera()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isCameraOpen, handleCloseCamera])

  return (
    <div className="w-full space-y-1.5">
      <div className="flex items-center gap-2">
        {/* Scanner Search Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (manualCode.trim()) void processBarcode(manualCode.trim())
          }}
          className="group flex flex-1 items-center gap-2 rounded-xl border border-black/15 bg-white p-1 shadow-xs transition-all focus-within:border-[#1D4ED8] focus-within:ring-2 focus-within:ring-[#2F6FED]/20"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
            <ScanLine size={14} />
          </span>

          <input
            id="barcode-scanner-search-input"
            name="barcodeSearch"
            ref={inputRef}
            type="text"
            placeholder="Scan or type a barcode / product code"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            disabled={disabled || loading}
            className="min-w-0 flex-1 bg-transparent px-1 py-1 text-xs font-semibold text-black placeholder:font-medium placeholder:text-gray-400 outline-none"
          />

          {manualCode && (
            <button
              type="submit"
              disabled={loading}
              className="h-7 shrink-0 rounded-lg bg-[#1D4ED8] px-3 text-[10px] font-black uppercase tracking-wider text-white transition-colors hover:bg-[#1E3A8A] cursor-pointer"
            >
              {loading ? '...' : 'Add'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsCameraOpen(true)}
            title="Scan with camera"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2.5 text-[10px] font-black uppercase tracking-wider text-black transition-colors hover:border-[#1D4ED8] hover:bg-[#1D4ED8] hover:text-white cursor-pointer"
          >
            <Camera size={13} />
            <span className="hidden sm:inline">Camera</span>
          </button>
        </form>
      </div>

      {/* Success Notification Pill */}
      {lastScannedName && (
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 px-3 py-1 rounded-full animate-in fade-in duration-150">
          <Sparkles size={13} className="text-emerald-600" />
          Added: <span className="font-semibold text-black">{lastScannedName}</span> (+1 qty)
        </div>
      )}

      {/* Error Notification Pill */}
      {errorMsg && (
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-300 px-3 py-1 rounded-full animate-in fade-in duration-150">
          <AlertCircle size={13} className="text-rose-600" />
          {errorMsg}
        </div>
      )}

      {/* Instant Webcam Scanner Modal */}
      {isCameraOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseCamera()
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
        >
          <div className="bg-white rounded-2xl max-w-md w-full border border-black/10 shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200 text-black">
            <div className="px-5 py-4 border-b border-[#2F6FED]/30 flex items-center justify-between bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD]">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black"><Camera size={17} /></span>
                <span className="text-base font-black tracking-tight text-black">Camera Barcode Scanner</span>
              </div>
              <button
                onClick={handleCloseCamera}
                className="w-8 h-8 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black hover:bg-[#1D4ED8] hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-4 flex flex-col items-center">
              <div className="relative w-full aspect-square max-w-[320px] rounded-2xl overflow-hidden border-2 border-[#2F6FED] bg-black">
                <video ref={videoRef} className="w-full h-full object-cover" />
                {/* Visual Laser Reticle Guide */}
                <div className="absolute inset-x-6 top-1/2 -translate-y-1/2 h-0.5 bg-red-500 shadow-[0_0_12px_red] animate-pulse" />
                <div className="absolute inset-6 border-2 border-dashed border-gray-400/60 rounded-xl pointer-events-none" />
              </div>

              {/* Camera Switcher if multiple devices */}
              {videoDevices.length > 1 && (
                <div className="mt-3 flex items-center gap-2 w-full max-w-[320px]">
                  <SwitchCamera size={15} className="text-[#1D4ED8] shrink-0" />
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => setSelectedDeviceId(e.target.value)}
                    className="w-full bg-white border border-black/10 text-xs font-semibold text-black rounded-lg px-2 py-1.5 outline-none focus:border-[#2F6FED]"
                  >
                    {videoDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <p className="text-xs text-black/55 mt-3 text-center font-semibold">
                Align the red line with the barcode sticker on the product
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
