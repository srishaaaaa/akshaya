import type { Metadata } from "next";
import { headers } from "next/headers";
import CouponView from "./CouponView";
import { loadCoupon, loadShop } from "./data";

export const dynamic = "force-dynamic";

type Search = { [key: string]: string | string[] | undefined };
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || "";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const [shop, coupon] = await Promise.all([loadShop(), loadCoupon(code)]);
  // Absolute preview-image URL on the address the customer opened (WhatsApp needs a full URL).
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host");
  const proto = h.get("x-forwarded-proto") || (host && /^(localhost|127\.)/.test(host) ? "http" : "https");
  const metadataBase = host ? new URL(`${proto}://${host}`) : undefined;
  const title = coupon ? `${coupon.percentage}% OFF · ${shop.name}` : `Coupon · ${shop.name}`;
  return {
    metadataBase,
    title,
    description: coupon ? `Your exclusive coupon ${coupon.code} from ${shop.name}` : undefined,
    robots: { index: false },
    // The link preview image (WhatsApp, etc.) is the coupon card itself: see opengraph-image.tsx.
    openGraph: { title },
  };
}

export default async function CouponPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Search>;
}) {
  const [{ code }, sp] = await Promise.all([params, searchParams]);
  const [shop, coupon] = await Promise.all([loadShop(), loadCoupon(code)]);
  const customerName = first(sp.n).replace(/[<>]/g, "").slice(0, 40);
  return <CouponView shop={shop} coupon={coupon} customerName={customerName} />;
}
