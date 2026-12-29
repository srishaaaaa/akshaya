/**
 * Premium maroon-and-gold privilege voucher (vector PDF), shared by the public coupon page.
 * Built-in PDF fonts only (they have no ₹ glyph, so amounts read "Rs.").
 * Every piece of text sits on maroon and is gold, cream or white, so nothing is dark-on-dark.
 */

export type CouponShop = { name: string; phone: string; address: string; instagram: string };
export type CouponPdfData = {
  code: string;
  percentage: number;
  minOrder: number;
  expiry: string | null;
  personal: boolean;
  /** Same status the coupon page shows; anything but "valid" is printed on the PDF instead of the terms line. */
  status?: "valid" | "expired" | "inactive" | "used_up";
};

export const COUPON_STATUS_TEXT = {
  expired: "This privilege has expired.",
  inactive: "This privilege is no longer active.",
  used_up: "This privilege has reached its usage limit.",
} as const;

export const COUPON_COLORS = {
  page: "#070E22", // deep navy around the ticket
  ticket: "#0F1F4B", // deep navy
  stub: "#0C193C", // left stub, a shade deeper
  codeBox: "#0A1634", // code panel
  gold: "#B4BAC6", // brushed silver accent (lines, labels)
  goldLight: "#FFFFFF",
  goldPale: "#E0E2E8",
  cream: "#E0E2E8",
  creamMuted: "#B4BAC6",
};
const C = COUPON_COLORS;

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** Draws the coupon as a vector PDF ticket (210 × 105 mm). `logo` is a round JPEG data URL (stub colour outside the circle) or null. */
export function buildCouponPdf(JsPDF: typeof import("jspdf").jsPDF, shop: CouponShop, c: CouponPdfData, customerName: string, logo: string | null) {
  const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: [210, 105], compress: true });
  const W = 210;
  const H = 105;
  const faint = (opacity: number, draw: () => void) => {
    doc.saveGraphicsState();
    const GState = (doc as unknown as { GState: new (o: Record<string, number>) => unknown }).GState;
    doc.setGState(new GState({ opacity, "stroke-opacity": opacity }));
    draw();
    doc.restoreGraphicsState();
  };

  // jsPDF's centring ignores charSpace, so spaced text is placed by hand.
  const spaced = (text: string, x: number, y: number, space: number, align: "left" | "center" | "right" = "left") => {
    const w = doc.getTextWidth(text) + space * (text.length - 1);
    const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    doc.text(text, left, y, { charSpace: space });
  };
  const diamond = (x: number, y: number, r: number, color = C.gold) => {
    doc.setFillColor(color);
    doc.triangle(x - r, y, x, y - r, x + r, y, "F");
    doc.triangle(x - r, y, x, y + r, x + r, y, "F");
  };
  /** Hairline – diamond – hairline divider. */
  const divider = (x1: number, x2: number, y: number) => {
    const mid = (x1 + x2) / 2;
    doc.setDrawColor(C.gold);
    doc.setLineWidth(0.25);
    doc.line(x1, y, mid - 2.6, y);
    doc.line(mid + 2.6, y, x2, y);
    diamond(mid, y, 1.1);
    diamond(mid - 4.2, y, 0.45);
    diamond(mid + 4.2, y, 0.45);
  };
  /** Gold L-shaped corner flourish with a small dot. */
  const corner = (x: number, y: number, dx: number, dy: number) => {
    doc.setDrawColor(C.gold);
    doc.setLineWidth(0.45);
    doc.line(x, y, x + 7 * dx, y);
    doc.line(x, y, x, y + 7 * dy);
    doc.setLineWidth(0.2);
    doc.line(x + 1.6 * dx, y + 1.6 * dy, x + 4.6 * dx, y + 1.6 * dy);
    doc.line(x + 1.6 * dx, y + 1.6 * dy, x + 1.6 * dx, y + 4.6 * dy);
    diamond(x + 8.6 * dx, y, 0.55);
    diamond(x, y + 8.6 * dy, 0.55);
  };

  // ── Page and ticket ──
  doc.setFillColor(C.page);
  doc.rect(0, 0, W, H, "F");
  doc.setFillColor(C.ticket);
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.8);
  doc.roundedRect(5, 5, W - 10, H - 10, 4.5, 4.5, "FD");

  // Fine diagonal sheen across the ticket, clipped to its frame
  doc.saveGraphicsState();
  doc.roundedRect(7.4, 7.4, W - 14.8, H - 14.8, 3.4, 3.4, null as unknown as string); // path only, used as the clip
  doc.clip();
  doc.discardPath();
  faint(0.07, () => {
    doc.setDrawColor(C.gold);
    doc.setLineWidth(0.18);
    for (let x = -H; x < W; x += 3.2) doc.line(x, H, x + H, 0);
  });
  doc.restoreGraphicsState();

  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.25);
  doc.roundedRect(7.4, 7.4, W - 14.8, H - 14.8, 3.4, 3.4, "S");

  // ── Left stub ──
  const stubW = 64;
  const cutX = 5 + stubW;
  doc.setFillColor(C.stub);
  doc.roundedRect(7.4, 7.4, stubW - 2.4, H - 14.8, 3.4, 3.4, "F");
  doc.rect(cutX - 4, 7.4, 4, H - 14.8, "F");
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.25);
  doc.roundedRect(7.4, 7.4, W - 14.8, H - 14.8, 3.4, 3.4, "S");

  const cx = 5 + stubW / 2 + 1;
  const cy = 39;

  // Sunburst and rings behind the logo
  faint(0.22, () => {
    doc.setDrawColor(C.gold);
    doc.setLineWidth(0.22);
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r1 = 20.8;
      const r2 = i % 2 === 0 ? 23.8 : 22.4;
      doc.line(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    }
  });
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.7);
  doc.circle(cx, cy, 18.2, "S");
  doc.setLineWidth(0.22);
  doc.circle(cx, cy, 20, "S");
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 - Math.PI / 2;
    diamond(cx + Math.cos(a) * 20, cy + Math.sin(a) * 20, 0.9);
  }
  if (logo) {
    doc.addImage(logo, "JPEG", cx - 17.4, cy - 17.4, 34.8, 34.8, undefined, "SLOW");
    doc.setDrawColor(C.gold);
    doc.setLineWidth(0.7);
    doc.circle(cx, cy, 17.6, "S");
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(5.8);
  doc.setTextColor(C.gold);
  spaced("PRIVILEGE CARD", cx, 13.4, 1.1, "center");

  doc.setFont("times", "bold");
  doc.setTextColor(C.goldLight);
  doc.setFontSize(15);
  let nameLines: string[] = doc.splitTextToSize(shop.name, stubW - 16);
  if (nameLines.length > 1) {
    doc.setFontSize(14);
    nameLines = doc.splitTextToSize(shop.name, stubW - 16).slice(0, 2);
  }
  doc.text(nameLines, cx, 67, { align: "center", lineHeightFactor: 1.05 });
  const afterName = 67 + (nameLines.length - 1) * 5.2;
  divider(cx - 17, cx + 17, afterName + 4.2);
  doc.setFont("times", "italic");
  doc.setFontSize(9.5);
  doc.setTextColor(C.cream);
  const reserved = customerName ? `Reserved for ${customerName}` : "With our compliments";
  doc.text(doc.splitTextToSize(reserved, stubW - 12)[0], cx, afterName + 10.6, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(5.6);
  doc.setTextColor(C.gold);
  spaced("FESTIVE COLLECTION", cx, H - 12.4, 0.9, "center");

  // ── Perforation with notches ──
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.35);
  doc.setLineDashPattern([1.2, 1.3], 0);
  doc.line(cutX, 12, cutX, H - 12);
  doc.setLineDashPattern([], 0);
  doc.setFillColor(C.page);
  doc.circle(cutX, 5, 4, "F");
  doc.circle(cutX, H - 5, 4, "F");
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.8);
  doc.circle(cutX, 5, 4, "S");
  doc.circle(cutX, H - 5, 4, "S");

  // Corners
  corner(10.2, 10.2, 1, 1);
  corner(10.2, H - 10.2, 1, -1);
  corner(W - 10.2, 10.2, -1, 1);
  corner(W - 10.2, H - 10.2, -1, -1);

  // ── Offer side ──
  const x0 = cutX + 9;
  const right = W - 17;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.6);
  doc.setTextColor(C.gold);
  spaced(c.personal ? "A PERSONAL PRIVILEGE" : "AN EXCLUSIVE PRIVILEGE", x0, 17.5, 1.1);
  if (customerName) {
    doc.setFont("times", "italic");
    doc.setFontSize(10.5);
    doc.setTextColor(C.cream);
    doc.text(doc.splitTextToSize(`Specially for ${customerName}`, 55)[0], right, 17.5, { align: "right" });
  }
  divider(x0, right, 21.5);

  doc.setFont("times", "bold");
  doc.setTextColor(C.goldLight);
  doc.setFontSize(50);
  const pct = `${c.percentage}%`;
  doc.text(pct, x0, 42);
  const pctW = doc.getTextWidth(pct);
  doc.setFontSize(20);
  doc.setTextColor("#FFFFFF");
  spaced("OFF", x0 + pctW + 3.5, 41, 1.6);
  doc.setFont("times", "italic");
  doc.setTextColor(C.cream);
  doc.setFontSize(11);
  doc.text(c.minOrder > 0 ? `on your purchase of Rs. ${inr(c.minOrder)} and above` : "on your next purchase with us", x0, 49);

  // Code panel: deep maroon, double gold frame, gold label, light-gold code
  const boxY = 54;
  const boxH = 16.5;
  doc.setFillColor(C.codeBox);
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.6);
  doc.roundedRect(x0, boxY, right - x0, boxH, 2.4, 2.4, "FD");
  doc.setLineWidth(0.2);
  doc.setLineDashPattern([1, 0.9], 0);
  doc.roundedRect(x0 + 1.2, boxY + 1.2, right - x0 - 2.4, boxH - 2.4, 1.6, 1.6, "S");
  doc.setLineDashPattern([], 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6);
  doc.setTextColor(C.gold);
  spaced("PRIVILEGE CODE", x0 + 5, boxY + 5.6, 0.9);
  doc.setFont("courier", "bold");
  doc.setFontSize(19);
  doc.setTextColor(C.goldPale);
  doc.text(c.code, x0 + 5, boxY + 13, { charSpace: 1.4 });
  // validity on the right of the code panel
  doc.setFont("helvetica", "bold");
  doc.setFontSize(5.6);
  doc.setTextColor(C.gold);
  spaced(c.expiry ? "VALID TILL" : "VALIDITY", right - 5, boxY + 5.6, 0.8, "right");
  doc.setFontSize(8.5);
  doc.setTextColor("#FFFFFF");
  doc.text(c.expiry ? fmtDate(c.expiry) : "No expiry", right - 5, boxY + 11.8, { align: "right" });

  // Details strip
  const stripY = 74.5;
  const colW = (right - x0) / 3;
  const details: [string, string][] = [
    ["MINIMUM BILL", c.minOrder > 0 ? `Rs. ${inr(c.minOrder)}` : "None"],
    ["DISCOUNT", `${c.percentage}% off`],
    ["REDEEM AT", "Billing counter"],
  ];
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.2);
  details.forEach(([k, v], i) => {
    const mx = x0 + colW * i + colW / 2;
    if (i > 0) doc.line(x0 + colW * i, stripY - 1.5, x0 + colW * i, stripY + 6.5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.4);
    doc.setTextColor(C.gold);
    spaced(k, mx, stripY + 1.2, 0.7, "center");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(C.cream);
    doc.text(v, mx, stripY + 5.6, { align: "center" });
  });

  // Terms + contact
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.3);
  doc.setTextColor(C.creamMuted);
  const terms = `Present this code at the billing counter to redeem. ${c.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers."}`;
  if (c.status && c.status !== "valid") {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(C.goldLight);
    doc.text(COUPON_STATUS_TEXT[c.status], x0, 85.5);
    doc.setFont("helvetica", "normal");
  } else {
    doc.text(doc.splitTextToSize(terms, right - x0)[0], x0, 85.5);
  }
  doc.setDrawColor(C.gold);
  doc.setLineWidth(0.15);
  doc.line(x0, 88, right, 88);
  doc.setFontSize(6.6);
  doc.setTextColor(C.cream);
  const contact = [shop.address, shop.phone && `Ph: ${shop.phone}`, shop.instagram && `Instagram: @${shop.instagram}`]
    .filter(Boolean)
    .join("   |   ");
  if (contact) doc.text(doc.splitTextToSize(contact, right - x0)[0], x0, 92.2);
  else {
    doc.setFont("times", "italic");
    doc.text(`Thank you for shopping with ${shop.name}`, x0, 92.2);
  }

  return doc;
}

export const couponPdfFileName = (shop: CouponShop, c: CouponPdfData) =>
  `${shop.name.replace(/[^A-Za-z0-9]+/g, "-")}-${c.code}.pdf`;
