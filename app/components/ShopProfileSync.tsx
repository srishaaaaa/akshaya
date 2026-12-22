"use client";

import { useEffect } from "react";
import {
  applyShopProfile,
  cacheShopProfile,
  getActiveChannel,
  isProfileStale,
  profileFromSettings,
  type SaleChannel,
} from "@/lib/brand";
import { applyShopTheme } from "@/lib/shopTheme";
import { prefsFromRow, rowHasPrefs, savePrefsLocal } from "@/lib/shopPrefs";
import { fetchStoreSettings } from "@/app/pos/actions";

/**
 * Loads both counters' shop profiles (Retail and Wholesale), caches them so any
 * invoice can print its own counter's details, and applies the active counter's
 * profile and colour app-wide. Returns true when the active profile changed.
 */
export async function syncShopProfiles(active: SaleChannel = getActiveChannel()): Promise<boolean> {
  const [retailRow, wholesaleRow] = await Promise.all([fetchStoreSettings("retail"), fetchStoreSettings("wholesale")]);
  if (!retailRow) return false;
  if (rowHasPrefs(retailRow)) savePrefsLocal(prefsFromRow(retailRow));

  const rows: Record<SaleChannel, any> = { retail: retailRow, wholesale: wholesaleRow || retailRow };
  const other: SaleChannel = active === "wholesale" ? "retail" : "wholesale";
  cacheShopProfile(profileFromSettings(rows[other]), other);

  const activeRow = rows[active];
  applyShopTheme(activeRow.card_color);
  const profile = profileFromSettings(activeRow);
  const stale = isProfileStale(profile, active);
  applyShopProfile(profile, true, active);
  // Changed only if the new profile was actually cached (avoids a reload loop when storage is blocked).
  return stale && !isProfileStale(profile, active);
}

/**
 * Loads the shop profiles saved in Store Settings and applies them app-wide.
 * If the active counter's profile differs from this browser's cached copy, the
 * page reloads once so every header, invoice and receipt picks up the new details.
 */
export default function ShopProfileSync() {
  useEffect(() => {
    // Customer-facing pages read their own details; never reload them.
    if (/^\/(pay|coupon)(\/|$)/.test(window.location.pathname)) return;
    let cancelled = false;
    (async () => {
      try {
        const changed = await syncShopProfiles();
        if (!cancelled && changed) window.location.reload();
      } catch {
        // Offline or DB unavailable: keep cached/default profile
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
