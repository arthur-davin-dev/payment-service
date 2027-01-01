import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

export const iamIssuer = process.env.IAM_BASE_URL ?? "http://localhost:9000";
export const iamClientId = process.env.IAM_CLIENT_ID ?? "front-bff-client";
export const iamRedirectUri =
  process.env.IAM_REDIRECT_URI ?? "http://localhost:3000/api/auth/callback";

export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};
export const logoutHintCookie = "payment_logout_hint";
export const logoutHintCookieOptions = {
  ...sessionCookieOptions,
  path: "/api/auth/logout",
};
export const flowCookieOptions = {
  ...sessionCookieOptions,
  path: "/api/auth/callback",
};

export function startIamAuthorization(returnTo: string, logout = false) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(24).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL("/oauth2/authorize", iamIssuer);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: iamClientId,
    redirect_uri: iamRedirectUri,
    scope: logout ? "openid" : "openid profile email",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  if (logout) url.searchParams.set("prompt", "none");

  const response = NextResponse.redirect(url, logout ? 303 : 307);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(
    (logout ? "iam_logout_flow_" : "iam_flow_") + state,
    verifier + "|" + returnTo,
    { ...flowCookieOptions, maxAge: 600 },
  );
  return response;
}

export function iamLogoutUrl(idToken: string) {
  const url = new URL("/connect/logout", iamIssuer);
  url.searchParams.set("id_token_hint", idToken);
  url.searchParams.set("post_logout_redirect_uri", new URL("/", iamRedirectUri).href);
  return url;
}
