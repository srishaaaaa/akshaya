"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { BILL_SCOPES, TAX_SCOPES, hasNestedTax, type BillFilter, type BillScope } from "@/lib/analytics";

/**
 * All Bills / GST / Non-GST of the Analytics page. (Nested GST choices are no longer used:
 * a single panel has no Retail / Wholesale split.)
 * On phones that box gets a row of its own, so it never covers the page tabs.
 */
export default function BillTypeFilter({ value, onChange }: { value: BillFilter; onChange: (next: BillFilter) => void }) {
  const [openScope, setOpenScope] = useState<BillScope | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openScope) return;
    // On click, not on press: closing moves the page up on phones, which must not change what was tapped.
    const closeOutside = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpenScope(null);
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenScope(null);
    };
    document.addEventListener("click", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("click", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [openScope]);

  const pickScope = (scope: BillScope) => {
    // Pressing the selected button again only opens or closes its list; the GST choice stays.
    if (scope !== value.scope) onChange({ scope, tax: "all" });
    setOpenScope(hasNestedTax(scope) && openScope !== scope ? scope : null);
  };

  return (
    <div ref={box} className={`flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 relative shadow-xs ${openScope ? "max-sm:mb-[53px]" : ""}`} role="group" aria-label="Bill type">
      {BILL_SCOPES.map(([scope, label]) => {
        const nested = hasNestedTax(scope);
        const open = openScope === scope;
        return (
          <div key={scope} className="max-sm:flex-1">
            <button
              type="button"
              aria-pressed={value.scope === scope}
              aria-expanded={nested ? open : undefined}
              onClick={() => pickScope(scope)}
              className={`inline-flex w-full items-center justify-center gap-1 px-3 py-1.5 max-sm:px-2 max-sm:py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                value.scope === scope ? "bg-[#002A9A] text-white shadow-sm" : "text-black hover:bg-black/5"
              }`}
            >
              {label}
              {nested && <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />}
            </button>
            {open && (
              <div
                role="group"
                aria-label={`${label} GST filter`}
                className="absolute -right-px top-full z-50 mt-1.5 flex items-center rounded-xl border border-[#2F6FED]/60 bg-[#F3F7FF] p-1 shadow-md max-sm:-left-px max-sm:mt-2 max-sm:rounded-2xl max-sm:p-1.5"
              >
                <span className="pl-1.5 pr-1 max-sm:px-2 text-[8px] max-sm:text-[9px] font-black uppercase tracking-wider text-[#001F73]">{label}:</span>
                {TAX_SCOPES.map(([tax, taxLabel]) => (
                  <button
                    key={tax}
                    type="button"
                    aria-pressed={value.tax === tax}
                    onClick={() => {
                      onChange({ scope, tax });
                      setOpenScope(null);
                    }}
                    className={`px-2 py-1 max-sm:flex-1 max-sm:py-2 rounded-lg max-sm:rounded-xl text-[9px] max-sm:text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${
                      value.tax === tax ? "bg-[#002A9A] text-white shadow-sm" : "text-black hover:bg-black/5"
                    }`}
                  >
                    {taxLabel}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
