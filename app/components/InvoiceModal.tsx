"use client";

import React, { useState, useEffect, useRef } from "react";
import { FileText, ArrowLeft, Loader2 } from "lucide-react";
import { fetchOrderById } from "@/app/pos/actions";
import DocumentViewShell from "./DocumentViewShell";
import PrintableReceipt from "./PrintableReceipt";
import { normalizeOrder } from "@/lib/normalizeOrder";
import PrintSettingsModal from "./PrintSettingsModal";

export interface InvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoiceData?: any | null;
  invoiceId?: string | null;
}

export default function InvoiceModal({
  isOpen,
  onClose,
  invoiceData,
  invoiceId,
}: InvoiceModalProps) {
  const [order, setOrder] = useState<any | null>(invoiceData || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPrintSettings, setShowPrintSettings] = useState(false);
  const receiptRef = useRef<HTMLDivElement>(null);

  // Sync or fetch order data
  useEffect(() => {
    if (!isOpen) {
      setOrder(null);
      setError(null);
      setShowPrintSettings(false);
      return;
    }

    // Direct in-memory data takes precedence - bypass remote fetch entirely!
    if (invoiceData) {
      setOrder(invoiceData);
      setLoading(false);
      setError(null);
      return;
    }

    // Only fetch if invoiceData is not available
    if (invoiceId) {
      setLoading(true);
      setError(null);
      fetchOrderById(invoiceId)
        .then((data) => {
          if (data) {
            setOrder(data);
          } else {
            setError(`Invoice #${invoiceId} could not be found.`);
          }
        })
        .catch((err) => {
          console.error("Failed to fetch invoice by ID:", err);
          setError("Failed to load invoice details.");
        })
        .finally(() => {
          setLoading(false);
        });
    }
  }, [isOpen, invoiceData, invoiceId]);

  if (!isOpen) return null;

  const handlePrint = () => {
    setShowPrintSettings(true);
  };

  // The number saved with the bill, or (older advance orders) the invoice number given when it was settled.
  const orderId = order ? normalizeOrder(order).invoiceNo || invoiceId || "—" : invoiceId || "—";
  const items: any[] = order?.items || [];
  const paymentMode = String(order?.paymentMode || order?.payment_mode || "CASH").toUpperCase();
  const isCredit = Boolean(order?.is_credit || paymentMode === "CREDIT" || order?.payment_method === "credit");
  const isGst = Boolean(order?.isGst || order?.is_gst);
  const billDate = order?.date || order?.bill_date || order?.createdAt || order?.created_at || new Date().toISOString();

  const grandTotal = Number(order?.grandTotal ?? order?.grand_total ?? order?.total ?? 0);
  const subtotal = Number(order?.subtotal || 0);

  // Normalize order object structure for PrintableReceipt using single source of truth
  const normalizedOrder = order
    ? {
        ...normalizeOrder(order),
        id: orderId,
        invoice_no: orderId,
        payment_mode: paymentMode,
      }
    : null;

  return (
    <>
      <DocumentViewShell
        title="Invoice Preview"
        number={orderId}
        printLabel="Print Invoice"
        onPrint={handlePrint}
        printDisabled={!normalizedOrder}
        fullPageHref={`/invoice/${orderId}`}
        onClose={onClose}
      >
        {loading && (
          <div className="min-h-[300px] flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 text-shop animate-spin" />
            <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">
              Loading Invoice Details...
            </span>
          </div>
        )}

        {error && !loading && (
          <div className="min-h-[300px] flex flex-col items-center justify-center p-6 text-center">
            <div className="w-12 h-12 rounded-xl bg-white border border-gray-200 flex items-center justify-center mb-3 text-gray-500 shadow-xs">
              <FileText className="w-6 h-6 text-shop" />
            </div>
            <h4 className="text-sm font-bold text-gray-900 mb-1">Invoice Not Found</h4>
            <p className="text-xs text-gray-500 max-w-sm mb-4">{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#002A9A] text-white text-xs font-semibold rounded-lg hover:bg-[#001F73] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
            </button>
          </div>
        )}

        {normalizedOrder && !loading && (
          <div ref={receiptRef} className="w-full flex justify-center py-2">
            <PrintableReceipt order={normalizedOrder} />
          </div>
        )}
      </DocumentViewShell>

      <PrintSettingsModal
        isOpen={showPrintSettings}
        onClose={() => setShowPrintSettings(false)}
        order={normalizedOrder}
      />
    </>
  );
}
