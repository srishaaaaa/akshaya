import { NextResponse, type NextRequest } from "next/server";
import { ROLE_COOKIE, readRoleToken } from "@/lib/roleToken";

/**
 * The older admin pages (/admin/...) are for admin and staff. A Sales login, or nobody logged in, is
 * sent to /pos here on the server, before the page loads, so typing the address does not get around it.
 */
export function proxy(request: NextRequest) {
  const role = readRoleToken(request.cookies.get(ROLE_COOKIE)?.value);
  if (role !== "admin" && role !== "staff") {
    const url = request.nextUrl.clone();
    url.pathname = "/pos";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*"],
};
