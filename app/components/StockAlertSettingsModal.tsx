"use client";

import React, { useState } from "react";
import { Bell, Volume2, X } from "lucide-react";
import { getPrefs, savePrefsLocal } from "@/lib/shopPrefs";
import { saveShopPrefs } from "@/app/pos/actions";

/**
 * Stock alert settings, opened from Inventory: the low-stock pop-up, its sound and the default
 * alert limit for products (and variants) without their own. Saves to this device at once and to
 * the shop's settings in the database.
 */
export default function StockAlertSettingsModal({ onClose }: { onClose: () => void }) {
  const start = getPrefs();
  const [alarm, setAlarm] = useState(start.lowStockAlarm);
  const [sound, setSound] = useState(start.alarmSound);
  const [limit, setLimit] = useState(String(start.defaultStockLimit));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null);

  const limitNum = Number(limit);
  const limitOk = limit.trim() !== "" && Number.isInteger(limitNum) && limitNum >= 0;

  const testSound = () => {
    try {
      const audio = new Audio("/alarm-buzzer.wav");
      void audio.play();
      setTimeout(() => audio.pause(), 2500);
    } catch {
      // ignore audio failure
    }
  };

  const save = async () => {
    if (!limitOk) {
      setMessage({ type: "error", text: "Enter a whole number, 0 or more." });
      return;
    }
    setSaving(true);
    setMessage(null);
    const prefs = { ...getPrefs(), lowStockAlarm: alarm, alarmSound: sound, defaultStockLimit: limitNum };
    savePrefsLocal(prefs); // works on this device straight away
    const res = await saveShopPrefs(prefs);
    setSaving(false);
    if (!res.success) {
      setMessage({ type: "error", text: `Saved on this device only: ${res.error}` });
      return;
    }
    onClose();
  };

  const toggle = (on: boolean, set: (v: boolean) => void, title: string, desc: string) => (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-black/10 bg-white px-4 py-3">
      <div>
        <p className="text-xs font-black text-black">{title}</p>
        <p className="text-[11px] font-medium text-black/50">{desc}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        onClick={() => set(!on)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${on ? "bg-[#1D4ED8]" : "bg-black/15"}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#2F6FED]/30 bg-gradient-to-br from-[#EEF4FF] via-white to-[#DCE7FD] px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#DCE7FD] via-[#2F6FED] to-[#1D4ED8] text-black">
              <Bell className="w-5 h-5" />
            </span>
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#1D4ED8]">Inventory</p>
              <h3 className="text-base font-black tracking-tight text-black">Stock Alert</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#1D4ED8] hover:border-[#1D4ED8] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          {toggle(alarm, setAlarm, "Low-stock alarm", "A pop-up when a product or size is at or below its alert limit.")}
          {toggle(sound, setSound, "Alarm sound", "Beeps every few seconds until someone acknowledges the alarm.")}
          <label className="block">
            <span className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Default low-stock limit (units)</span>
            <input
              type="number"
              min={0}
              step={1}
              value={limit}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => setLimit(e.target.value)}
              className="w-full sm:max-w-[10rem] bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-[#2F6FED]"
            />
            <span className="mt-1.5 block text-[11px] font-medium text-black/50">
              Used for products and sizes without their own alert.{" "}
              {limitOk && limitNum > 0 ? `They alert at ${limitNum} or fewer.` : "0 means they alert only when out of stock."}
            </span>
          </label>
          <button
            type="button"
            onClick={testSound}
            className="inline-flex items-center gap-2 rounded-xl border border-black/10 bg-white px-3.5 py-2 text-[10px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" /> Test sound
          </button>
          {message && (
            <p className={`text-[11px] font-semibold ${message.type === "error" ? "text-[#DC2626]" : "text-[#16A34A]"}`}>{message.text}</p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-black/10 bg-[#F7F9FE] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl bg-[#1D4ED8] hover:bg-[#1E3A8A] disabled:opacity-60 px-5 py-2.5 text-[11px] font-black uppercase tracking-wider text-white transition-colors cursor-pointer"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
