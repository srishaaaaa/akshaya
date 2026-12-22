/** Premium sapphire-and-platinum coupon ticket PDF (Akshaya blue theme), shared by the public coupon page. Uses only built-in PDF fonts (no ₹ glyph, so "Rs."). */

export type CouponShop = { name: string; phone: string; address: string; instagram: string };
export type CouponPdfData = { code: string; percentage: number; minOrder: number; expiry: string | null; personal: boolean };

// Sapphire body with platinum foil accents.
const PAGE = "#000F38"; // midnight surround
const INK = "#002A9A"; // Akshaya sapphire (ticket body)
const PANEL = "#001A66"; // deeper sapphire stub
const GOLD = "#C9D6EE"; // platinum foil (lines, headings)
const GOLD_DEEP = "#7F98CC"; // brushed silver (fine rules)
const GOLD_SOFT = "#FFFFFF"; // bright platinum highlights
const MUTED = "#A9B8D8"; // soft blue-grey body text
const CODE_BG = "#00185C";

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** Draws the coupon as a vector PDF ticket (210 × 105 mm). `logo` is a JPEG/PNG data URL or null. */
export function buildCouponPdf(JsPDF: typeof import("jspdf").jsPDF, shop: CouponShop, c: CouponPdfData, customerName: string, logo: string | null) {
  const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: [210, 105] });
  const W = 210;
  const H = 105;

  // jsPDF's centring ignores charSpace, so centre spaced text by hand.
  const spaced = (text: string, cx: number, y: number, space: number) => {
    const w = doc.getTextWidth(text) + space * (text.length - 1);
    doc.text(text, cx - w / 2, y, { charSpace: space });
  };
  const diamond = (x: number, y: number, r: number) => {
    doc.setFillColor(GOLD);
    doc.triangle(x - r, y, x, y - r, x + r, y, "F");
    doc.triangle(x - r, y, x, y + r, x + r, y, "F");
  };

  // Page + ticket body with a double gold frame
  doc.setFillColor(PAGE);
  doc.rect(0, 0, W, H, "F");
  doc.setFillColor(INK);
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.7);
  doc.roundedRect(6, 6, W - 12, H - 12, 5, 5, "FD");
  // Light sweep: a few soft diagonal bands across the sapphire body
  try {
    const gs = (doc as any).GState ? new (doc as any).GState({ opacity: 0.06 }) : null;
    if (gs) {
      doc.saveGraphicsState();
      doc.setGState(gs);
      doc.setFillColor("#FFFFFF");
      for (const [x, w] of [[96, 16], [118, 5], [150, 9]] as const) {
        doc.triangle(x, 8.2, x + w, 8.2, x + w - 30, H - 8.2, "F");
        doc.triangle(x, 8.2, x + w - 30, H - 8.2, x - 30, H - 8.2, "F");
      }
      doc.restoreGraphicsState();
    }
  } catch {
    // transparency not supported: plain sapphire is fine
  }
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.25);
  doc.roundedRect(8.2, 8.2, W - 16.4, H - 16.4, 3.8, 3.8, "S");

  // Left panel
  const panelW = 66;
  doc.setFillColor(PANEL);
  doc.roundedRect(8.2, 8.2, panelW - 2.2, H - 16.4, 3.8, 3.8, "F");
  doc.rect(6 + panelW - 6, 8.2, 6, H - 16.4, "F");
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.3);
  doc.roundedRect(11, 11, panelW - 10, H - 22, 3, 3, "S");

  const cx = 6 + panelW / 2;
  if (logo) {
    doc.setFillColor("#FFFFFF");
    doc.circle(cx, 36, 20.5, "F");
    doc.addImage(logo, "JPEG", cx - 13.5, 22.5, 27, 27);
    doc.setDrawColor(GOLD);
    doc.setLineWidth(0.6);
    doc.circle(cx, 36, 20.5, "S");
    doc.setLineWidth(0.2);
    doc.circle(cx, 36, 22, "S");
  }
  doc.setTextColor(GOLD_SOFT);
  doc.setFont("times", "bold");
  const nameLines = doc.splitTextToSize(shop.name.toUpperCase(), panelW - 16);
  doc.setFontSize(nameLines.length > 1 ? 10.5 : 12);
  doc.text(nameLines, cx, 66, { align: "center", lineHeightFactor: 1.15 });
  diamond(cx - 12, H - 18.4, 0.9);
  diamond(cx + 12, H - 18.4, 0.9);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.2);
  doc.setTextColor(GOLD);
  spaced("PRIVILEGE", cx, H - 17.4, 0.9);

  // Perforation with notches
  const cutX = 6 + panelW;
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.35);
  doc.setLineDashPattern([1.4, 1.4], 0);
  doc.line(cutX, 13, cutX, H - 13);
  doc.setLineDashPattern([], 0);
  doc.setFillColor(PAGE);
  doc.circle(cutX, 6, 4.2, "F");
  doc.circle(cutX, H - 6, 4.2, "F");
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.7);
  doc.circle(cutX, 6, 4.2, "S");
  doc.circle(cutX, H - 6, 4.2, "S");

  // Right content
  const x0 = cutX + 10;
  const right = W - 15;
  doc.setTextColor(GOLD);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text(c.personal ? "A PERSONAL PRIVILEGE" : "EXCLUSIVE PRIVILEGE", x0, 20, { charSpace: 1 });
  if (customerName) {
    doc.setFont("times", "italic");
    doc.setFontSize(11.5);
    doc.setTextColor(GOLD_SOFT);
    doc.text(`Specially for ${customerName}`, right, 20, { align: "right" });
  }
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.2);
  doc.line(x0, 23.5, right, 23.5);

  doc.setFont("times", "bold");
  doc.setTextColor(GOLD);
  doc.setFontSize(48);
  doc.text(`${c.percentage}%`, x0, 44);
  const pctW = doc.getTextWidth(`${c.percentage}%`);
  doc.setFontSize(22);
  doc.setTextColor("#FFFFFF");
  doc.text("OFF", x0 + pctW + 3, 44);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(MUTED);
  doc.setFontSize(9.5);
  doc.text(c.minOrder > 0 ? `on your purchase of Rs. ${inr(c.minOrder)} and above` : "on your next purchase", x0, 51.5);

  // Code box
  doc.setFillColor(CODE_BG);
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.5);
  doc.setLineDashPattern([1.8, 1.2], 0);
  doc.roundedRect(x0, 57, right - x0, 15, 2.5, 2.5, "FD");
  doc.setLineDashPattern([], 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  doc.setTextColor(GOLD_DEEP);
  doc.text("PRIVILEGE CODE", x0 + 5, 62.3, { charSpace: 0.7 });
  doc.setFont("courier", "bold");
  doc.setFontSize(17);
  doc.setTextColor("#FFFFFF");
  doc.text(c.code, x0 + 5, 69.2, { charSpace: 1.3 });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(GOLD);
  // Right-align by hand: jsPDF's align ignores charSpace.
  const validText = c.expiry ? `VALID TILL ${fmtDate(c.expiry).toUpperCase()}` : "NO EXPIRY";
  const validW = doc.getTextWidth(validText) + 0.3 * (validText.length - 1);
  doc.text(validText, right - 5 - validW, 66.5, { charSpace: 0.3 });

  // Terms + contact
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(MUTED);
  const terms = [
    "Present this code at the billing counter to redeem.",
    c.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers.",
  ];
  doc.text(terms, x0, 78, { lineHeightFactor: 1.4 });
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.2);
  doc.line(x0, 84, right, 84);
  doc.setFontSize(7);
  doc.setTextColor("#DCE6F8");
  const contact = [shop.address, [shop.phone && `Ph: ${shop.phone}`, shop.instagram && `Instagram: @${shop.instagram}`].filter(Boolean).join("   ·   ")]
    .filter(Boolean)
    .map((l) => doc.splitTextToSize(l as string, right - x0)[0]);
  doc.text(contact, x0, 88.5, { lineHeightFactor: 1.45 });

  return doc;
}

export const couponPdfFileName = (shop: CouponShop, c: CouponPdfData) =>
  `${shop.name.replace(/[^A-Za-z0-9]+/g, "-")}-${c.code}.pdf`;
