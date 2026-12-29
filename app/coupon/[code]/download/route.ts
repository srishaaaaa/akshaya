import { jsPDF } from "jspdf";
import { buildCouponPdf, couponPdfFileName } from "@/lib/couponPdf";
import { COUPON_LOGO_JPEG } from "@/lib/couponLogo";
import { loadCoupon, loadShop } from "../data";

export const dynamic = "force-dynamic";

/**
 * Download Privilege: the coupon PDF made on the server and sent as a real file download.
 * A plain link works everywhere, including WhatsApp's built-in browser and phones, where a
 * PDF built in the page (a blob: link) cannot be saved.
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [shop, coupon] = await Promise.all([loadShop(), loadCoupon(code)]);
  if (!coupon) {
    return new Response("This coupon could not be found.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const name = (new URL(request.url).searchParams.get("n") || "").replace(/[<>]/g, "").slice(0, 40);
  try {
    const doc = buildCouponPdf(jsPDF, shop, coupon, name, COUPON_LOGO_JPEG);
    const bytes = doc.output("arraybuffer");
    const file = couponPdfFileName(shop, coupon);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(file)}`,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("Coupon PDF failed:", err);
    return new Response("Could not create the coupon PDF. Please try again.", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
}

/** Lets the coupon page check the file can be made before starting the download (no body). */
export async function HEAD(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const coupon = await loadCoupon(code);
  return new Response(null, { status: coupon ? 200 : 404, headers: { "Cache-Control": "no-store" } });
}
