"use client";

import React, { useState } from "react";
import { Copy, Check, Download, Loader2, MapPin, Phone, AtSign } from "lucide-react";

export type CouponCardData = {
  code: string;
  percentage: number;
  minOrder: number;
  expiry: string | null; // YYYY-MM-DD
  personal: boolean;
  status: "valid" | "expired" | "inactive" | "used_up";
};

type Shop = { name: string; phone: string; address: string; instagram: string };

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

const STATUS_TEXT: Record<Exclude<CouponCardData["status"], "valid">, string> = {
  expired: "This privilege has expired.",
  inactive: "This privilege is no longer active.",
  used_up: "This privilege has reached its usage limit.",
};

// Royal blue palette: deep navy page, royal blue ticket, soft silver accents. Kept flat and calm (no glows or shimmer).
const PAGE_BG = "bg-[radial-gradient(ellipse_at_top,#0D1A40_0%,#070E22_55%,#040813_100%)]";
const NOTCH = "bg-[#070E22]";
const TICKET = "bg-[linear-gradient(160deg,#1B2A55_0%,#0F1F4B_55%,#0C1940_100%)]";
// Brushed-silver foil: a static gradient, no animation.
const SILVER_EDGE = "bg-[linear-gradient(135deg,#F4F5F8_0%,#9097A6_28%,#E8EAEF_50%,#7C8496_74%,#DADDE4_100%)]";
const SILVER_TEXT = "bg-gradient-to-b from-white via-[#DADEE6] to-[#8E96A8] bg-clip-text text-transparent";

/** Thin silver hairline with a small diamond. */
function Ornament({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-1.5 ${className}`} aria-hidden>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-[#CACED7]/60" />
      <span className="h-1 w-1 rotate-45 border border-[#CACED7]/80" />
      <span className="h-1.5 w-1.5 rotate-45 bg-[#DADEE6]" />
      <span className="h-1 w-1 rotate-45 border border-[#CACED7]/80" />
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-[#CACED7]/60" />
    </div>
  );
}

/** Silver filigree corner: double bracket, a scroll and a diamond. Drawn for the top-left, mirrored for the rest. */
function CornerFiligree({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={`pointer-events-none absolute h-9 w-9 text-[#CACED7] md:h-11 md:w-11 ${className}`} fill="none" stroke="currentColor">
      <path d="M2 30 V8 Q2 2 8 2 H30" strokeWidth="1.1" opacity="0.85" />
      <path d="M7 24 V11 Q7 7 11 7 H24" strokeWidth="0.7" opacity="0.55" />
      <path d="M11 15 C11 11 15 11 15 13 C15 15 13 15.5 12.5 14" strokeWidth="0.8" opacity="0.8" />
      <path d="M30 2 C34 2 36 5 34 7 C32.5 8.5 30.5 7 31.5 5.5" strokeWidth="0.8" opacity="0.7" />
      <path d="M2 30 C2 34 5 36 7 34 C8.5 32.5 7 30.5 5.5 31.5" strokeWidth="0.8" opacity="0.7" />
      <rect x="16.5" y="16.5" width="3" height="3" transform="rotate(45 18 18)" fill="currentColor" stroke="none" opacity="0.9" />
    </svg>
  );
}

function Corners() {
  return (
    <>
      <CornerFiligree className="left-2 top-2" />
      <CornerFiligree className="right-2 top-2 -scale-x-100" />
      <CornerFiligree className="bottom-2 left-2 -scale-y-100" />
      <CornerFiligree className="bottom-2 right-2 -scale-x-100 -scale-y-100" />
    </>
  );
}

/** Fine guilloche lines, like the engraving on a banknote. Very faint. */
function Guilloche({ className = "" }: { className?: string }) {
  const lines = Array.from({ length: 14 }, (_, i) => {
    const y = 20 + i * 11;
    let d = `M0 ${y}`;
    for (let x = 0; x <= 400; x += 10) d += ` L${x} ${(y + Math.sin((x + i * 9) / 18) * 6 + Math.sin((x - i * 13) / 41) * 4).toFixed(1)}`;
    return <path key={i} d={d} />;
  });
  return (
    <svg aria-hidden viewBox="0 0 400 180" preserveAspectRatio="none" className={`pointer-events-none absolute ${className}`} fill="none" stroke="#CACED7" strokeWidth="0.5">
      {lines}
    </svg>
  );
}

/** Engraved silver rosette behind the logo. */
function Rosette() {
  return (
    <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute left-1/2 top-1/2 h-[175%] w-[175%] -translate-x-1/2 -translate-y-1/2 opacity-25" fill="none" stroke="#CACED7" strokeWidth="0.6">
      {Array.from({ length: 18 }, (_, i) => (
        <ellipse key={i} cx="100" cy="100" rx="88" ry="34" transform={`rotate(${i * 10} 100 100)`} />
      ))}
    </svg>
  );
}

export default function CouponView({ shop, coupon, customerName }: { shop: Shop; coupon: CouponCardData | null; customerName: string }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!coupon) {
    return (
      <main className={`flex min-h-[100dvh] w-full items-center justify-center p-6 ${PAGE_BG}`}>
        <div className={`relative max-w-xs rounded-2xl border border-[#CACED7]/25 px-8 py-9 text-center shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)] ${TICKET}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.png" alt={`${shop.name} logo`} className="mx-auto mb-5 h-16 w-16 rounded-full bg-white object-cover ring-1 ring-[#CACED7]/70 ring-offset-4 ring-offset-[#0F1F4B]" />
          <h1 className="font-serif text-xl font-semibold text-white">Privilege not found</h1>
          <Ornament className="mx-auto my-4 w-28" />
          <p className="text-sm leading-relaxed text-[#CACED7]">Please check the link, or ask {shop.name} to send it again.</p>
        </div>
      </main>
    );
  }

  const valid = coupon.status === "valid";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  // The PDF is made on the server and opened as a normal file download, which works in WhatsApp's
  // built-in browser and on phones (a PDF built inside the page cannot be saved there).
  const downloadUrl = `/coupon/${encodeURIComponent(coupon.code)}/download${customerName ? `?n=${encodeURIComponent(customerName)}` : ""}`;
  const download = async () => {
    setBusy(true);
    setError("");
    try {
      const check = await fetch(downloadUrl, { method: "HEAD", cache: "no-store" });
      if (!check.ok) throw new Error(String(check.status));
      window.location.assign(downloadUrl);
      setTimeout(() => setBusy(false), 2500); // the file download leaves this page open
    } catch {
      setError("Could not download the privilege. Check the connection and try again.");
      setBusy(false);
    }
  };

  const details = [
    { k: "Valid Till", v: coupon.expiry ? fmtDate(coupon.expiry) : "No expiry" },
    { k: "Minimum Bill", v: coupon.minOrder > 0 ? `₹${inr(coupon.minOrder)}` : "None" },
    { k: "Redeem At", v: "Billing counter" },
  ];

  return (
    // One screen, no scrolling: landscape card on desktop, portrait card on phones.
    <main className={`relative flex min-h-[100dvh] w-full items-center justify-center overflow-hidden p-3 sm:p-6 ${PAGE_BG}`}>
      {/* brushed-silver edge */}
      <div className={`relative w-full max-w-[340px] rounded-2xl p-[1.5px] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.8)] md:max-w-[720px] ${SILVER_EDGE}`}>
      <div className={`relative flex w-full flex-col overflow-hidden rounded-[0.95rem] md:flex-row ${TICKET}`}>
        {/* inner silver hairline frame + filigree corners */}
        <div className="pointer-events-none absolute inset-[6px] rounded-[0.75rem] border border-[#CACED7]/35" />
        <div className="pointer-events-none absolute inset-[9px] rounded-[0.6rem] border border-[#CACED7]/12" />
        <Corners />

        {/* ── Stub ── */}
        <div className="relative flex shrink-0 flex-col items-center justify-center bg-[#0C193C]/60 px-6 pb-4 pt-5 text-center md:w-[33%] md:py-9">
          <p className="hidden text-[8.5px] font-medium uppercase tracking-[0.45em] text-[#CACED7] md:block">Privilege Card</p>
          <div className="relative md:mt-6">
            <Rosette />
            <div className={`relative rounded-full p-[2px] ${SILVER_EDGE}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icon.png"
                alt={`${shop.name} logo`}
                className="h-[clamp(3rem,8dvh,4.5rem)] w-[clamp(3rem,8dvh,4.5rem)] rounded-full border-[3px] border-[#0F1F4B] bg-white object-cover md:h-20 md:w-20"
              />
            </div>
          </div>
          <h1 className="mt-3 font-serif text-lg font-semibold leading-snug md:mt-5 tracking-wide text-white md:text-xl">{shop.name}</h1>
          <Ornament className="mt-2 w-28 md:mt-3" />
          <p className="mt-2 font-serif text-[13px] italic md:mt-3 text-[#CACED7]">
            {customerName ? (
              <>
                Reserved for <span className="not-italic font-semibold text-white">{customerName}</span>
              </>
            ) : (
              "With our compliments"
            )}
          </p>
        </div>

        {/* ── Perforation: horizontal on phones, vertical on desktop ── */}
        <div className="relative h-5 shrink-0 md:h-auto md:w-5">
          <span className={`absolute -left-2.5 top-0 z-10 h-5 w-5 rounded-full ${NOTCH} md:-top-2.5 md:left-0`} />
          <span className={`absolute -right-2.5 top-0 z-10 h-5 w-5 rounded-full ${NOTCH} md:-bottom-2.5 md:left-0 md:right-auto md:top-auto`} />
          <span className="absolute left-5 right-5 top-1/2 border-t border-dashed border-[#CACED7]/35 md:bottom-5 md:left-1/2 md:right-auto md:top-5 md:border-l md:border-t-0" />
        </div>

        {/* ── Offer ── */}
        <div className="relative flex min-w-0 flex-1 flex-col px-5 pb-5 pt-3 text-center md:px-8 md:py-8 md:text-left">
          <Guilloche className="inset-x-0 top-0 h-[45%] w-full opacity-[0.12]" />
          <p className="text-[8.5px] font-medium uppercase tracking-[0.45em] text-[#9FA5B7]">
            {coupon.personal ? "A Personal Privilege" : "An Exclusive Privilege"}
          </p>

          <div className="mt-1 flex items-end justify-center gap-3 md:justify-start">
            <span className={`px-0.5 font-serif text-[clamp(2.75rem,9dvh,4.25rem)] font-semibold leading-[1.1] ${SILVER_TEXT}`}>{coupon.percentage}%</span>
            <span className="pb-2 font-serif text-lg font-medium uppercase tracking-[0.3em] text-[#CACED7] md:text-xl">Off</span>
          </div>
          <p className="mt-1 font-serif text-sm italic text-[#CACED7]">
            {coupon.minOrder > 0 ? `on your purchase of ₹${inr(coupon.minOrder)} and above` : "on your next purchase with us"}
          </p>

          {/* Code */}
          <button
            type="button"
            onClick={copy}
            className="group mt-4 flex w-full md:mt-5 items-center justify-between gap-3 rounded-lg border border-[#CACED7]/45 bg-[#0A1634]/80 shadow-[inset_0_0_0_3px_#0A1634,inset_0_0_0_4px_rgba(202,206,215,0.18)] px-4 py-2.5 text-left transition-colors hover:border-[#CACED7]/55"
          >
            <span className="min-w-0">
              <span className="block text-[8px] font-medium uppercase tracking-[0.35em] text-[#9FA5B7]">Privilege Code</span>
              <span className="mt-0.5 block truncate font-mono text-lg font-semibold tracking-[0.25em] text-white" data-testid="coupon-code">{coupon.code}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#CACED7]/40 px-3 py-1 text-[10px] font-medium uppercase tracking-[0.18em] text-[#E0E2E8] transition-colors group-hover:bg-white/10">
              {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
            </span>
          </button>

          {/* Details */}
          <div className="mt-3 grid grid-cols-3 divide-x divide-[#CACED7]/20 rounded-lg border border-[#CACED7]/20 py-2">
            {details.map((d) => (
              <div key={d.k} className="px-2 text-center">
                <p className="text-[7.5px] font-medium uppercase tracking-[0.25em] text-[#9FA5B7]">{d.k}</p>
                <p className="mt-0.5 text-[11.5px] font-semibold text-white">{d.v}</p>
              </div>
            ))}
          </div>

          {!valid && (
            <p className="mt-3 rounded-lg border border-[#CACED7]/30 bg-white/5 px-3 py-2 text-center text-xs font-semibold text-[#E0E2E8]">
              {STATUS_TEXT[coupon.status as Exclude<CouponCardData["status"], "valid">]}
            </p>
          )}

          <p className="mt-2 text-[10.5px] leading-relaxed md:mt-3 text-[#9FA5B7]">
            Present this code at the billing counter.{" "}
            {coupon.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers."}
          </p>

          <button
            type="button"
            onClick={download}
            disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[linear-gradient(180deg,#F7F8FA_0%,#D3D7DF_100%)] shadow-[0_1px_0_rgba(255,255,255,0.6)_inset] md:mt-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.25em] text-[#0F1F4B] transition hover:brightness-105 disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {busy ? "Preparing…" : "Download Privilege"}
          </button>
          {error && <p className="mt-1.5 text-center text-xs font-semibold text-[#FFD2D2]">{error}</p>}

          {/* Contact */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-0.5 border-t border-[#CACED7]/15 pt-2.5 md:mt-4 md:pt-3 text-[10px] text-[#CACED7] md:justify-start">
            {shop.address && (
              <span className="flex items-center gap-1.5"><MapPin size={11} className="shrink-0 text-[#9FA5B7]" /> {shop.address}</span>
            )}
            {shop.phone && (
              <span className="flex items-center gap-1.5"><Phone size={11} className="shrink-0 text-[#9FA5B7]" /> {shop.phone}</span>
            )}
            {shop.instagram && (
              <span className="flex items-center gap-1.5"><AtSign size={11} className="shrink-0 text-[#9FA5B7]" /> {shop.instagram}</span>
            )}
          </div>
        </div>
      </div>
      </div>
    </main>
  );
}
