import { cookies } from "next/headers";
import { ROLE_COOKIE, ROLE_MAX_AGE, makeRoleToken, readRoleToken, type Role } from "./roleToken";

/**
 * Signed role cookie set at login. Server actions read it to know who is really asking,
 * instead of trusting the role the browser sends (staff could change that in the browser).
 */
export type { Role };

export async function setRoleCookie(role: Role): Promise<void> {
  const store = await cookies();
  store.set(ROLE_COOKIE, makeRoleToken(role), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ROLE_MAX_AGE,
  });
}

export async function clearRoleCookie(): Promise<void> {
  const store = await cookies();
  store.delete(ROLE_COOKIE);
}

/** The role proven by the signed cookie, or null when there is none / it was tampered with / it expired. */
export async function currentRole(): Promise<Role | null> {
  const store = await cookies();
  return readRoleToken(store.get(ROLE_COOKIE)?.value);
}
