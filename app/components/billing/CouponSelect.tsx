"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, Tag, X } from "lucide-react";
import { fetchCoupons } from "@/app/pos/actions";
import { couponBlocked, couponProblem, couponSummary, type CouponRow } from "@/lib/coupons";

/**
 * Coupon Discount: click to see the shop's coupons (from the coupons table). Coupons that can be used
 * on this bill are selectable; the others are greyed out with the reason (expired, used up, minimum
 * order...). A code can also be typed. The final check is done on the server (onApply).
 */
export default function CouponSelect({
  subtotal,
  phone,
  applied,
  onApply,
  onRemove,
  heightClass = "h-9",
}: {
  subtotal: number;
  phone?: string | null;
  applied: { code: string; percentage: number; discount: number } | null;
  /** Validates on the server and applies; returns the reason when it cannot be applied. */
  onApply: (code: string) => Promise<string | null>;
  onRemove: () => void;
  heightClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const [coupons, setCoupons] = useState<CouponRow[] | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const rows = (await fetchCoupons().catch(() => [])) as CouponRow[];
    setCoupons(rows.filter((c) => c.is_active)); // turned-off coupons are not offered at all
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open, load]);

  // Inside a scrolling form the list can open below the fold: bring all of it, Apply included, into view.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: "nearest" });
  }, [open, coupons]);

  const apply = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setBusy(clean);
    setError("");
    const problem = await onApply(clean).catch((e) => String(e?.message || e));
    setBusy(null);
    if (problem) setError(problem);
    else {
      setOpen(false);
      setTyped("");
    }
  };

  if (applied) {
    return (
      <div className={`flex ${heightClass} items-center justify-between gap-2 rounded-lg border border-[#2F6FED]/60 bg-[#E6EEFD] px-2.5 text-xs`}>
        <span className="flex min-w-0 items-center gap-1.5 font-black text-[#001F73]">
          <Tag className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{applied.code}</span>
          <span className="shrink-0 font-bold text-black/70">{applied.percentage}% off</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono font-black text-black">-₹{applied.discount.toFixed(2)}</span>
          <button type="button" onClick={onRemove} aria-label={`Remove coupon ${applied.code}`} className="rounded p-1 text-black/60 hover:bg-white hover:text-[#DC2626] cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>
    );
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) void load(); // fresh usage counts every time the list opens
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`flex ${heightClass} w-full items-center justify-between gap-2 rounded-lg border border-black/15 bg-white px-3 text-xs font-bold text-black hover:border-[#2F6FED] cursor-pointer`}
      >
        <span className="flex items-center gap-1.5 text-black/70"><Tag className="h-3.5 w-3.5 text-[#002A9A]" /> Choose a coupon</span>
        <ChevronDown className={`h-4 w-4 text-[#002A9A] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {error && <p role="alert" className="mt-1 text-[10px] font-bold text-[#DC2626]">{error}</p>}
      {open && (
        <div ref={panel} className="absolute left-0 right-0 z-[60] scroll-mb-3 mt-1 max-h-72 overflow-y-auto rounded-xl border border-black/10 bg-white p-1.5 shadow-xl" role="listbox" aria-label="Coupons">
          {coupons === null && (
            <p className="flex items-center gap-2 px-2 py-3 text-xs font-semibold text-black/70"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading coupons…</p>
          )}
          {coupons?.length === 0 && <p className="px-2 py-3 text-xs font-semibold text-black/70">No active coupons. Create one in Coupons.</p>}
          {[...(coupons || [])].sort((a, b) => Number(Boolean(couponProblem(a, subtotal, phone))) - Number(Boolean(couponProblem(b, subtotal, phone)))).map((c) => {
            const reason = couponProblem(c, subtotal, phone);
            const ok = !reason;
            const hard = couponBlocked(c); // expired / used up: never selectable
            return (
              <button
                key={c.code}
                type="button"
                role="option"
                aria-selected={false}
                aria-disabled={!ok}
                disabled={!ok || busy !== null}
                onClick={() => apply(c.code)}
                className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left ${ok ? "hover:bg-[#E6EEFD] cursor-pointer" : "cursor-not-allowed bg-black/[0.03]"}`}
              >
                <span className="min-w-0">
                  <span className={`block text-xs font-black tracking-wider ${ok ? "text-black" : "text-black/60"}`}>{c.code}</span>
                  <span className="block text-[10px] font-semibold text-black/70">{couponSummary(c)}</span>
                  {reason && <span className={`block text-[10px] font-bold ${hard ? "text-[#DC2626]" : "text-[#B45309]"}`}>{reason}</span>}
                </span>
                {ok && (
                  <span className="shrink-0 rounded-md bg-[#002A9A] px-2 py-1 text-[9px] font-black uppercase tracking-wider text-white">
                    {busy === c.code.toUpperCase() ? "…" : "Apply"}
                  </span>
                )}
              </button>
            );
          })}
          <div className="mt-1 flex gap-1.5 border-t border-black/10 px-1 pt-2">
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void apply(typed);
                }
              }}
              placeholder="Or type a code"
              aria-label="Coupon code"
              className="h-8 min-w-0 flex-1 rounded-md border border-black/15 px-2 text-xs font-bold uppercase tracking-wider text-black placeholder:font-semibold placeholder:normal-case placeholder:tracking-normal placeholder:text-black/55 focus:border-[#2F6FED] focus:outline-none"
            />
            <button
              type="button"
              disabled={!typed.trim() || busy !== null}
              onClick={() => apply(typed)}
              className="h-8 shrink-0 rounded-md bg-[#002A9A] px-3 text-[10px] font-black uppercase tracking-wider text-white disabled:opacity-50 cursor-pointer"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
