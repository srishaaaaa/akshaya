"use client";

import React, { useState } from "react";
import { GST_PRESETS, MAX_GST_RATE, fmtRate, parseGstRate, type TaxMode } from "@/lib/gst";

/**
 * One bill / quotation line's GST: a rate dropdown (presets + Custom) with Inclusive / Exclusive
 * shown compactly under it. Changing it changes only this line, never the product.
 * `readOnly` (Sales login) shows the rate and mode as text.
 */
export default function LineGstControl({
  rate,
  mode,
  onChange,
  readOnly = false,
  idPrefix,
}: {
  rate: number | null | undefined;
  mode: TaxMode | null | undefined;
  onChange: (next: { gst_rate: number; tax_mode: TaxMode }) => void;
  readOnly?: boolean;
  idPrefix: string;
}) {
  const r = Number(rate) || 0;
  const m: TaxMode = mode === "exclusive" ? "exclusive" : "inclusive";
  const isPreset = (GST_PRESETS as readonly number[]).includes(r);
  const [custom, setCustom] = useState<boolean>(!isPreset);
  const [draft, setDraft] = useState<string>(isPreset ? "" : String(r));

  if (readOnly) {
    return (
      <div className="text-center leading-tight" aria-label="GST">
        <p className="text-xs font-black text-black">{r > 0 ? fmtRate(r) : "No GST"}</p>
        {r > 0 && <p className="text-[9px] font-bold uppercase tracking-wider text-black/65">{m === "inclusive" ? "Incl." : "Excl."}</p>}
      </div>
    );
  }

  const showCustom = custom || !isPreset;
  return (
    <div className="flex flex-col items-stretch gap-0.5 min-w-0">
      {showCustom ? (
        <div className="flex h-[30px] items-center overflow-hidden rounded-md border border-[#2F6FED]/60 bg-white">
          <input
            id={`${idPrefix}-gst-custom`}
            type="number"
            min={0}
            max={MAX_GST_RATE}
            step="0.01"
            inputMode="decimal"
            aria-label="Custom GST %"
            value={draft}
            placeholder="%"
            onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => {
              setDraft(e.target.value);
              const n = parseGstRate(e.target.value);
              if (n !== null) onChange({ gst_rate: n, tax_mode: m });
            }}
            className="w-full min-w-0 h-full px-1 text-center text-[11px] font-black text-black focus:outline-none"
          />
          <button
            type="button"
            title="Back to the GST list"
            onClick={() => {
              setCustom(false);
              setDraft("");
              if (!(GST_PRESETS as readonly number[]).includes(r)) onChange({ gst_rate: 0, tax_mode: m });
            }}
            className="h-full shrink-0 bg-[#E6EEFD] px-1 text-[10px] font-black text-[#001F73] cursor-pointer"
          >
            ▾
          </button>
        </div>
      ) : (
        <select
          id={`${idPrefix}-gst`}
          aria-label="GST rate"
          value={String(r)}
          onChange={(e) => {
            if (e.target.value === "custom") {
              setCustom(true);
              setDraft(r > 0 ? String(r) : "");
              setTimeout(() => document.getElementById(`${idPrefix}-gst-custom`)?.focus(), 30);
              return;
            }
            onChange({ gst_rate: Number(e.target.value) || 0, tax_mode: m });
          }}
          className="h-[30px] w-full rounded-md border border-black/15 bg-white px-1 text-center text-[11px] font-black text-black focus:border-[#2F6FED] focus:outline-none cursor-pointer"
        >
          {GST_PRESETS.map((p) => (
            <option key={p} value={String(p)}>
              {p === 0 ? "No GST" : `${p}%`}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>
      )}
      {r > 0 && (
        <button
          type="button"
          aria-label={`GST ${m}. Change to ${m === "inclusive" ? "exclusive" : "inclusive"}`}
          title={m === "inclusive" ? "Price already includes GST. Tap for Exclusive (GST added on top)." : "GST is added on top of the price. Tap for Inclusive."}
          onClick={() => onChange({ gst_rate: r, tax_mode: m === "inclusive" ? "exclusive" : "inclusive" })}
          className="text-center text-[9px] font-black uppercase tracking-wider text-[#001F73] hover:underline cursor-pointer"
        >
          {m === "inclusive" ? "Incl. GST" : "Excl. GST"}
        </button>
      )}
    </div>
  );
}
