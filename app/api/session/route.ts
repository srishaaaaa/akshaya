import { NextResponse } from "next/server";
import { verifyPasscode } from "@/app/pos/actions";

/**
 * Login as a plain request instead of a server action. A server action that sets a cookie makes
 * Next.js refresh the page tree, and on the live site that refresh restarted the /pos page before
 * the login answer arrived, so Authenticate seemed to do nothing. A fetch to this route sets the
 * same signed httpOnly cookie without touching the page.
 */
export async function POST(request: Request) {
  let passcode = "";
  try {
    const body = await request.json();
    passcode = typeof body?.passcode === "string" ? body.passcode : "";
  } catch {
    passcode = "";
  }
  const result = await verifyPasscode(passcode);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
