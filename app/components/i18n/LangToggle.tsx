"use client";

import React, { useCallback, useEffect, useState } from "react";
import { tr, UI_LANGS, UI_LANG_STORAGE, type UiKey, type UiLang } from "@/lib/i18n";

/**
 * Remembers the chosen label language for one screen ("product" form or "billing"); each screen keeps
 * its own choice. Default English. Changing it only changes labels, never any entered data.
 */
export function useUiLang(scope: keyof typeof UI_LANG_STORAGE): [UiLang, (l: UiLang) => void] {
  const [lang, setLang] = useState<UiLang>("en");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(UI_LANG_STORAGE[scope]);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read the saved choice once, after hydration
      if (saved === "ta") setLang("ta");
    } catch {
      /* storage blocked: stay English */
    }
  }, [scope]);
  const choose = useCallback(
    (l: UiLang) => {
      setLang(l);
      try {
        window.localStorage.setItem(UI_LANG_STORAGE[scope], l);
      } catch {
        /* ignore */
      }
    },
    [scope],
  );
  return [lang, choose];
}

/** A label that switches to Tamil. Tamil text gets lang="ta" (Tamil font, no letter spacing or capitals). */
export function L({ lang, k, children }: { lang: UiLang; k: UiKey; children: string }) {
  if (lang !== "ta") return <>{children}</>;
  return (
    <span lang="ta" className="tamil-label">
      {tr("ta", k, children)}
    </span>
  );
}

/** Compact English | தமிழ் switch. */
export default function LangToggle({ lang, onChange, className = "" }: { lang: UiLang; onChange: (l: UiLang) => void; className?: string }) {
  return (
    <div role="group" aria-label="Label language" className={`inline-flex h-8 shrink-0 items-center rounded-lg border border-black/15 bg-white p-0.5 ${className}`}>
      {UI_LANGS.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={lang === o.id}
          lang={o.id}
          onClick={() => onChange(o.id)}
          className={`h-full rounded-md px-2.5 text-[11px] font-bold cursor-pointer transition-colors ${
            lang === o.id ? "bg-[#002A9A] text-white" : "text-black hover:bg-black/5"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
