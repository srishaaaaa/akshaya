import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { loadCoupon, loadShop } from "./data";

// Link preview for the coupon link sent on WhatsApp: the same deep navy card as the page and the PDF.
export const alt = "Privilege coupon";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const MAROON = "#0F1F4B";
const STUB = "#0C193C";
const DEEP = "#0A1634";
const PAGE = "#070E22";
const GOLD = "#B4BAC6";
const GOLD_LIGHT = "#FFFFFF";
const CREAM = "#E0E2E8";

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

async function logo(): Promise<string | null> {
  try {
    const data = await readFile(join(process.cwd(), "public", "icon.png"));
    return `data:image/png;base64,${data.toString("base64")}`;
  } catch {
    return null;
  }
}

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [shop, coupon, logoSrc] = await Promise.all([loadShop(), loadCoupon(code), logo()]);

  const label = (text: string, extra: Record<string, string | number> = {}) => (
    <div style={{ display: "flex", fontSize: 18, letterSpacing: 7, color: GOLD, fontWeight: 700, ...extra }}>{text}</div>
  );

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: PAGE, padding: 28 }}>
        <div
          style={{
            flex: 1,
            display: "flex",
            background: MAROON,
            border: `2px solid ${GOLD}`,
            borderRadius: 32,
            overflow: "hidden",
          }}
        >
          {/* Stub */}
          <div
            style={{
              width: 380,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              background: STUB,
              borderRight: `2px dashed ${GOLD}`,
              padding: 30,
            }}
          >
            {label("PRIVILEGE CARD")}
            <div
              style={{
                marginTop: 26,
                width: 210,
                height: 210,
                borderRadius: 105,
                border: `2px solid ${GOLD}`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {logoSrc ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <img src={logoSrc} width={190} height={190} style={{ borderRadius: 95, background: "#FFFFFF" }} />
              ) : null}
            </div>
            <div style={{ display: "flex", marginTop: 26, fontSize: 38, fontWeight: 700, color: GOLD_LIGHT, textAlign: "center" }}>
              {shop.name}
            </div>
            <div style={{ display: "flex", alignItems: "center", marginTop: 14 }}>
              <div style={{ width: 70, height: 1, background: GOLD }} />
              <div style={{ width: 12, height: 12, background: GOLD, transform: "rotate(45deg)", margin: "0 12px" }} />
              <div style={{ width: 70, height: 1, background: GOLD }} />
            </div>
          </div>

          {/* Offer */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "40px 56px" }}>
            {label(coupon?.personal ? "A PERSONAL PRIVILEGE" : "AN EXCLUSIVE PRIVILEGE")}
            {coupon ? (
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", alignItems: "flex-end", marginTop: 14 }}>
                  <div style={{ display: "flex", fontSize: 150, fontWeight: 700, color: GOLD_LIGHT, lineHeight: 1 }}>{coupon.percentage}%</div>
                  <div style={{ display: "flex", fontSize: 54, fontWeight: 700, color: "#FFFFFF", letterSpacing: 10, marginLeft: 20, marginBottom: 18 }}>
                    OFF
                  </div>
                </div>
                <div style={{ display: "flex", fontSize: 30, color: CREAM, marginTop: 8 }}>
                  {coupon.minOrder > 0 ? `on your purchase of ₹${inr(coupon.minOrder)} and above` : "on your next purchase with us"}
                </div>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    marginTop: 30,
                    background: DEEP,
                    border: `2px solid ${GOLD}`,
                    borderRadius: 18,
                    padding: "16px 28px",
                  }}
                >
                  {label("PRIVILEGE CODE", { fontSize: 16 })}
                  <div style={{ display: "flex", fontSize: 58, fontWeight: 700, color: GOLD_LIGHT, letterSpacing: 10, marginTop: 4 }}>
                    {coupon.code}
                  </div>
                </div>
                <div style={{ display: "flex", fontSize: 24, color: CREAM, marginTop: 20 }}>
                  {coupon.expiry ? `Valid till ${fmtDate(coupon.expiry)}` : "No expiry"} · Redeem at the billing counter
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", fontSize: 48, color: GOLD_LIGHT, marginTop: 20 }}>Privilege not found</div>
            )}
          </div>
        </div>
      </div>
    ),
    size,
  );
}
