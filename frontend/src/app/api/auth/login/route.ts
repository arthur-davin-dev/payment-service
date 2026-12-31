import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/api/auth/callback",
};

export async function GET(request: NextRequest) {
  const destination = request.nextUrl.searchParams.get("return_to") ?? "/";
  const returnTo =
    destination === "/profile" ||
    /^\/\?(?:order_id=[0-9a-f-]{36}|payment_id=[1-9][0-9]*)$/i.test(destination)
      ? destination
      : "/";
  const issuer = process.env.IAM_BASE_URL ?? "http://localhost:9000";
  const clientId = process.env.IAM_CLIENT_ID ?? "front-bff-client";
  const redirectUri =
    process.env.IAM_REDIRECT_URI ?? "http://localhost:3000/api/auth/callback";
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL("/oauth2/authorize", issuer);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid profile email",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set("iam_flow_" + state, verifier + "|" + returnTo, {
    ...cookieOptions,
    maxAge: 600,
  });
  return response;
}
