// lib/orderSource.ts
//
// Where a completed bill came from, read from what the database saved with it: the credit flags, the
// advance paid earlier, and the quotation kept in the bill's details. Nothing is guessed from its text.

export type OrderSource = { kind: 'CREDIT' | 'ADVANCE' | 'QUOTATION'; label: string; ref: string };

const up = (v: unknown) => String(v ?? '').trim().toUpperCase();

/** Every earlier document behind this bill. A quotation billed on credit and paid later has two. */
export function orderSources(order: any): OrderSource[] {
  if (!order) return [];
  const out: OrderSource[] = [];
  const invoiceNo = String(order.invoice_no || order.invoiceNo || '').trim();
  const reference = String(order.reference_number || '').trim();
  const settled = up(order.status) === 'COMPLETED' || String(order.credit_status || '').toLowerCase() === 'paid';

  // A credit bill keeps its invoice number when it is paid, so that number is the original credit's.
  const credit = Boolean(order.is_credit || order.credit_status || up(order.payment_mode) === 'CREDIT' || up(order.payment_method) === 'CREDIT');
  if (credit && settled) out.push({ kind: 'CREDIT', label: 'Converted from Credit', ref: invoiceNo });

  // Older advances had their own DEP number; newer ones keep their invoice number.
  const advance = Boolean(order.is_advance || Number(order.advance_paid_earlier) > 0 || up(reference).startsWith('DEP-') || up(order.order_type) === 'ADVANCE');
  if (advance && settled) {
    out.push({ kind: 'ADVANCE', label: 'Converted from Advance Order', ref: up(reference).startsWith('DEP-') ? reference : invoiceNo });
  }

  const quotationNo = String(order.quotation_no || '').trim();
  if (quotationNo) out.push({ kind: 'QUOTATION', label: 'Converted from Quotation', ref: quotationNo });
  return out;
}

type QuotationLink = { id: string; quotation_no: string; converted_order_id?: string | null; converted_invoice_no?: string | null };

/** The saved quotation this bill was made from, matched on the ids both records hold. */
export function quotationOfOrder<Q extends QuotationLink>(order: any, quotations: Q[]): Q | null {
  if (!order || !quotations.length) return null;
  const quotationId = String(order.quotation_id || '');
  const orderId = String(order.id || '');
  const invoiceNo = String(order.invoice_no || order.invoiceNo || '');
  const quotationNo = String(order.quotation_no || '');
  return (
    (quotationId && quotations.find((q) => q.id === quotationId)) ||
    (orderId && quotations.find((q) => q.converted_order_id === orderId)) ||
    (invoiceNo && quotations.find((q) => q.converted_invoice_no === invoiceNo)) ||
    (quotationNo && quotations.find((q) => q.quotation_no === quotationNo)) ||
    null
  );
}
