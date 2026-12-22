"use client";

import React, { useState } from "react";
import { Copy, Check, Download, Loader2, MapPin, Phone, AtSign } from "lucide-react";
import { buildCouponPdf, couponPdfFileName } from "@/lib/couponPdf";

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

// Platinum foil used for headline text on the sapphire card.
const FOIL = "bg-gradient-to-b from-white via-[#DCE6F8] to-[#8FA6D4] bg-clip-text text-transparent";
const PAGE_BG =
  "bg-[radial-gradient(ellipse_at_top,#0B2E96_0%,#001447_48%,#000A26_100%)]";
/** Sapphire card body with a soft light source at the top-left. */
const CARD_BG = "bg-[radial-gradient(120%_90%_at_0%_0%,#0A3BC2_0%,#002A9A_38%,#001A66_72%,#00103D_100%)]";
/** Platinum foil edge around the card. */
const EDGE = "bg-gradient-to-br from-white via-[#9FB3DC] to-[#1E3A8A]";

/** Loads the logo and shrinks it to a small JPEG so the PDF stays light. */
async function logoDataUrl(): Promise<string | null> {
  try {
    const img = new Image();
    img.src = "/icon.png";
    await img.decode();
    const size = 320;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#FFFFFF"; // the AP logo sits on white
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return null;
  }
}

async function downloadPdf(shop: Shop, c: CouponCardData, customerName: string) {
  const [{ jsPDF }, logo] = await Promise.all([import("jspdf"), logoDataUrl()]);
  buildCouponPdf(jsPDF, shop, c, customerName, logo).save(couponPdfFileName(shop, c));
}

/** Small platinum diamond ornament flanked by hairlines. */
function Ornament({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`} aria-hidden>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-[#C9D6EE]/80" />
      <span className="h-1.5 w-1.5 rotate-45 bg-gradient-to-br from-white to-[#9FB3DC] shadow-[0_0_8px_rgba(201,214,238,0.8)]" />
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-[#C9D6EE]/80" />
    </div>
  );
}

/** Platinum L-shaped corner flourishes inside the card frame. */
function Corners() {
  const base = "pointer-events-none absolute h-5 w-5 border-[#C9D6EE]/80";
  return (
    <>
      <span className={`${base} left-3 top-3 border-l border-t`} />
      <span className={`${base} right-3 top-3 border-r border-t`} />
      <span className={`${base} bottom-3 left-3 border-b border-l`} />
      <span className={`${base} bottom-3 right-3 border-b border-r`} />
    </>
  );
}

export default function CouponView({ shop, coupon, customerName }: { shop: Shop; coupon: CouponCardData | null; customerName: string }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!coupon) {
    return (
      <main className={`flex min-h-[100dvh] w-full items-center justify-center p-6 ${PAGE_BG}`}>
        <div className={`rounded-[1.6rem] ${EDGE} p-px shadow-2xl`}>
          <div className={`relative max-w-sm rounded-[1.55rem] ${CARD_BG} px-8 py-10 text-center`}>
            <Corners />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.png" alt={`${shop.name} logo`} className="mx-auto mb-5 h-20 w-20 rounded-full bg-white object-contain p-1.5 ring-1 ring-[#C9D6EE] ring-offset-4 ring-offset-[#002A9A]" />
            <h1 className={`font-serif text-2xl font-bold ${FOIL}`}>Privilege not found</h1>
            <Ornament className="mx-auto my-4 w-32" />
            <p className="text-sm leading-relaxed text-[#A9B8D8]">Please check the link, or ask {shop.name} to send it again.</p>
          </div>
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

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      await downloadPdf(shop, coupon, customerName);
    } catch {
      setError("Could not create the PDF. Please try again.");
    } finally {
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
      {/* soft sapphire glow behind the card */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[680px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#2F6FED]/25 blur-[120px]" />

      {/* Foil edge */}
      <div className={`relative w-full max-w-[380px] rounded-[1.6rem] ${EDGE} p-px shadow-[0_40px_100px_-30px_rgba(10,59,194,0.75)] md:max-w-[880px]`}>
        <div className={`relative flex flex-col overflow-hidden rounded-[1.55rem] ${CARD_BG} md:flex-row`}>
          {/* fine diagonal sheen */}
          <div className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.035)_0px,rgba(255,255,255,0.035)_1px,transparent_1px,transparent_9px)]" />
          {/* platinum light sweep */}
          <div className="pointer-events-none absolute -left-1/4 -top-1/2 h-[200%] w-1/3 rotate-[25deg] bg-gradient-to-r from-transparent via-white/[0.07] to-transparent" />
          <Corners />

          {/* ── Stub ── */}
          <div className="relative flex shrink-0 flex-col items-center justify-center px-6 pb-7 pt-8 text-center md:w-[34%] md:py-10">
            <p className="text-[9px] font-semibold uppercase tracking-[0.5em] text-[#C9D6EE]/90">Privilege Card</p>
            <div className="relative mt-4 md:mt-5">
              <div className="absolute -inset-2 rounded-full border border-[#C9D6EE]/40" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icon.png"
                alt={`${shop.name} logo`}
                className="relative h-[clamp(4rem,12dvh,6rem)] w-[clamp(4rem,12dvh,6rem)] rounded-full bg-white object-contain p-2 ring-1 ring-[#C9D6EE] shadow-[0_0_30px_rgba(201,214,238,0.35)] md:h-28 md:w-28"
              />
            </div>
            <h1 className={`mt-4 font-serif text-xl font-bold leading-tight tracking-wide md:mt-5 md:text-2xl ${FOIL}`}>{shop.name}</h1>
            <Ornament className="mt-3 w-36" />
            {customerName ? (
              <p className="mt-3 font-serif text-sm italic text-[#DCE6F8]">
                Reserved for <span className="not-italic font-semibold text-white">{customerName}</span>
              </p>
            ) : (
              <p className="mt-3 font-serif text-sm italic text-[#DCE6F8]">With our compliments</p>
            )}
          </div>

          {/* ── Perforation: horizontal on phones, vertical on desktop ── */}
          <div className="relative h-6 shrink-0 md:h-auto md:w-6">
            <span className="absolute -left-3 top-0 h-6 w-6 rounded-full bg-[#000F38] shadow-[inset_0_0_0_1px_rgba(201,214,238,0.6)] md:-top-3 md:left-0" />
            <span className="absolute -right-3 top-0 h-6 w-6 rounded-full bg-[#000F38] shadow-[inset_0_0_0_1px_rgba(201,214,238,0.6)] md:-bottom-3 md:left-0 md:right-auto md:top-auto" />
            <span className="absolute left-5 right-5 top-1/2 border-t border-dashed border-[#C9D6EE]/45 md:bottom-5 md:left-1/2 md:right-auto md:top-5 md:border-l md:border-t-0" />
          </div>

          {/* ── Offer ── */}
          <div className="relative flex min-w-0 flex-1 flex-col px-6 pb-6 pt-5 text-center md:px-9 md:py-9 md:text-left">
            <p className="text-[9px] font-semibold uppercase tracking-[0.5em] text-[#C9D6EE]/90">
              {coupon.personal ? "A Personal Privilege" : "An Exclusive Privilege"}
            </p>

            <div className="mt-2 flex items-end justify-center gap-3 md:justify-start">
              <span className={`font-serif text-[clamp(3.6rem,12dvh,5.5rem)] font-bold leading-[0.9] ${FOIL}`}>
                {coupon.percentage}%
              </span>
              <span className="pb-2 font-serif text-xl font-semibold uppercase tracking-[0.35em] text-white md:text-2xl">Off</span>
            </div>
            <p className="mt-2 font-serif text-[15px] italic text-[#A9B8D8]">
              {coupon.minOrder > 0 ? `on your purchase of ₹${inr(coupon.minOrder)} and above` : "on your next purchase with us"}
            </p>

            {/* Code */}
            <button
              type="button"
              onClick={copy}
              className="group mt-5 flex w-full items-center justify-between gap-3 rounded-xl border border-[#C9D6EE]/50 bg-gradient-to-r from-[#00185C] via-[#000F38] to-[#00185C] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] px-4 py-3 text-left transition-colors hover:border-white"
            >
              <span className="min-w-0">
                <span className="block text-[8.5px] font-semibold uppercase tracking-[0.4em] text-[#9FB3DC]">Privilege Code</span>
                <span className="mt-0.5 block truncate font-mono text-[22px] font-bold tracking-[0.28em] text-white">{coupon.code}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#C9D6EE]/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#DCE6F8] transition-colors group-hover:bg-white group-hover:text-[#002A9A]">
                {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
              </span>
            </button>

            {/* Details */}
            <div className="mt-4 grid grid-cols-3 divide-x divide-[#C9D6EE]/20 rounded-xl border border-[#C9D6EE]/25 bg-white/[0.03] py-2.5">
              {details.map((d) => (
                <div key={d.k} className="px-2 text-center">
                  <p className="text-[8px] font-semibold uppercase tracking-[0.3em] text-[#9FB3DC]">{d.k}</p>
                  <p className="mt-1 text-[12px] font-semibold text-white">{d.v}</p>
                </div>
              ))}
            </div>

            {!valid && (
              <p className="mt-3 rounded-lg border border-[#C9D6EE]/40 bg-white/10 px-3 py-2 text-center text-xs font-semibold text-white">
                {STATUS_TEXT[coupon.status as Exclude<CouponCardData["status"], "valid">]}
              </p>
            )}

            <p className="mt-3 text-[11px] leading-relaxed text-[#8FA0C6]">
              Present this code at the billing counter.{" "}
              {coupon.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers."}
            </p>

            <button
              type="button"
              onClick={download}
              disabled={busy || !valid}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#B7C7E8] via-white to-[#B7C7E8] py-3 text-[11px] font-bold uppercase tracking-[0.3em] text-[#002A9A] shadow-[0_10px_30px_-10px_rgba(201,214,238,0.7)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-50 md:mt-auto"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
              {busy ? "Preparing…" : "Download Privilege"}
            </button>
            {error && <p className="mt-1.5 text-center text-xs font-semibold text-red-400">{error}</p>}

            {/* Contact */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-[#C9D6EE]/15 pt-3 text-[10.5px] text-[#8FA0C6] md:justify-start">
              {shop.address && (
                <span className="flex items-center gap-1.5"><MapPin size={11} className="shrink-0 text-[#C9D6EE]" /> {shop.address}</span>
              )}
              {shop.phone && (
                <span className="flex items-center gap-1.5"><Phone size={11} className="shrink-0 text-[#C9D6EE]" /> {shop.phone}</span>
              )}
              {shop.instagram && (
                <span className="flex items-center gap-1.5"><AtSign size={11} className="shrink-0 text-[#C9D6EE]" /> {shop.instagram}</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
