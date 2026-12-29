import { createHmac, timingSafeEqual } from "crypto";

/**
 * The signed login-role token kept in the httpOnly "rnr_role" cookie ("<role>.<expiry>.<hmac>").
 * Pure functions (no Next.js imports) so both server actions and proxy.ts can check it.
 */
export const ROLE_COOKIE = "rnr_role";
export const ROLE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, like the remembered login

export type Role = "admin" | "staff" | "sales";

function secret(): string {
  // SESSION_SECRET is best; otherwise a server-only value built from the env passcodes.
  return (
    process.env.SESSION_SECRET ||
    `akshaya:${process.env.ADMIN_PASSCODE || "admin123"}:${process.env.STAFF_PASSCODE || process.env.NEXT_PUBLIC_STAFF_PASSCODE || "staff123"}:${process.env.NEXT_PUBLIC_SUPABASE_URL || ""}`
  );
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("hex");

export function makeRoleToken(role: Role, now = Date.now()): string {
  const payload = `${role}.${now + ROLE_MAX_AGE * 1000}`;
  return `${payload}.${sign(payload)}`;
}

/** The role proven by the token, or null when there is none / it was tampered with / it expired. */
export function readRoleToken(raw: string | null | undefined, now = Date.now()): Role | null {
  const [role, exp, sig] = String(raw || "").split(".");
  if (!role || !exp || !sig || !/^[0-9a-f]+$/i.test(sig)) return null;
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(sign(`${role}.${exp}`), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (!(Number(exp) > now)) return null;
  return role === "admin" || role === "staff" || role === "sales" ? role : null;
}
