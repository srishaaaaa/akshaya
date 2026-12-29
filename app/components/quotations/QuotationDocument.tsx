"use client";

import React from "react";
import PrintableReceipt from "@/app/components/PrintableReceipt";
import { normalizeOrder } from "@/lib/normalizeOrder";
import { quotationAsPrintOrder, quotationPrintDoc, type Quotation } from "@/lib/quotations";

/**
 * A quotation on screen: after it is created in Billing, from the eye icon, and on the shared link.
 * It is the same template, fed the same way, as Print -> A4 (PrintSettingsModal), so there is only one design,
 * and phones show the same page with smaller type instead of a scaled-down picture of it.
 */
export default function QuotationDocument({ quotation }: { quotation: Quotation }) {
  const order = normalizeOrder(quotationAsPrintOrder(quotation));
  if (!order) return null;
  const doc = quotationPrintDoc(quotation);
  return (
    <PrintableReceipt order={order} paper="a4" size="a4" docTitle={doc.title} docMeta={doc.meta} hidePayment={doc.hidePayment} notes={doc.notes} sheet />
  );
}
