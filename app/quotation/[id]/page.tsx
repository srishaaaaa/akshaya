import type { Metadata } from "next";
import { FileText } from "lucide-react";
import QuotationDocument from "@/app/components/quotations/QuotationDocument";
import { getQuotation } from "@/lib/quotationStore";
import { DEFAULT_SHOP_PROFILE } from "@/lib/brand";
import QuotationPageActions from "./QuotationPageActions";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const q = await getQuotation(id).catch(() => null);
  return {
    title: q ? `Quotation ${q.quotation_no} · ${DEFAULT_SHOP_PROFILE.name}` : `Quotation · ${DEFAULT_SHOP_PROFILE.name}`,
    robots: { index: false },
  };
}

/** The quotation link shared on WhatsApp: view, print or save as PDF. Read-only. */
export default async function QuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const q = await getQuotation(id).catch(() => null);
  if (!q) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-zinc-50 p-6 text-center font-sans text-zinc-800">
        <FileText className="mb-3 h-8 w-8 text-[#002A9A]" />
        <h1 className="text-lg font-black">Quotation not found</h1>
        <p className="mt-1 text-sm text-zinc-700">Please check the link, or ask {DEFAULT_SHOP_PROFILE.name} to send it again.</p>
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh flex-col items-center bg-zinc-100/70 px-3 py-6 font-sans text-zinc-900 sm:px-6 print:bg-white print:p-0">
      <div className="mb-4 w-full max-w-[760px] print:hidden">
        <QuotationPageActions />
      </div>
      <QuotationDocument quotation={q} />
    </main>
  );
}
