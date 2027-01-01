import { NextRequest, NextResponse } from "next/server";
import {
  iamLogoutUrl,
  logoutHintCookie,
  logoutHintCookieOptions,
  sessionCookieOptions,
  startIamAuthorization,
} from "@/lib/iamAuth";

export function POST(request: NextRequest) {
  const origin = request.headers.get("Origin");
  const sameOrigin =
    origin === request.nextUrl.origin ||
    ((!origin || origin === "null") &&
      request.headers.get("Sec-Fetch-Site") === "same-origin");
  if (!sameOrigin) {
    return NextResponse.json(
      { detail: "Could not verify this request." },
      { status: 403 },
    );
  }

  const idToken = request.cookies.get(logoutHintCookie)?.value;
  // Sessions created before the logout hint was stored need one silent IAM round trip.
  const response = idToken
    ? NextResponse.redirect(iamLogoutUrl(idToken), 303)
    : request.cookies.has("payment_session")
      ? startIamAuthorization("/", true)
      : NextResponse.redirect(new URL("/", request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.cookies.set("payment_session", "", {
    ...sessionCookieOptions,
    maxAge: 0,
  });
  response.cookies.set(logoutHintCookie, "", {
    ...logoutHintCookieOptions,
    maxAge: 0,
  });
  return response;
}
