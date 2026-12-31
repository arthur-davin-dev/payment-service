import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = params.get("state");
  const flowCookie =
    state && /^[A-Za-z0-9_-]{32}$/.test(state)
      ? "iam_flow_" + state
      : undefined;
  const flow = flowCookie ? request.cookies.get(flowCookie)?.value : undefined;
  const [verifier, destination = "/"] = flow?.split("|", 2) ?? [];
  const returnTo =
    destination === "/profile" ||
    /^\/\?(?:order_id=[0-9a-f-]{36}|payment_id=[1-9][0-9]*)$/i.test(destination)
      ? destination
      : "/";
  function finish(path: string) {
    const response = NextResponse.redirect(new URL(path, request.url));
    response.headers.set("Cache-Control", "no-store");
    if (flowCookie) {
      response.cookies.set(flowCookie, "", {
        path: "/api/auth/callback",
        maxAge: 0,
      });
    }
    return response;
  }

  if (!verifier) return finish("/?auth_error=expired");
  if (params.get("error") === "access_denied")
    return finish("/?auth_error=cancelled");
  if (!code || params.has("error")) return finish("/?auth_error=authorization");
  const issuer = process.env.IAM_BASE_URL ?? "http://localhost:9000";
  const clientId = process.env.IAM_CLIENT_ID ?? "front-bff-client";
  const clientSecret = process.env.IAM_CLIENT_SECRET;
  if (!clientSecret) return finish("/?auth_error=client");

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri:
      process.env.IAM_REDIRECT_URI ?? "http://localhost:3000/api/auth/callback",
    code_verifier: verifier,
  });
  const formEncode = (value: string) =>
    new URLSearchParams({ value }).toString().slice("value=".length);
  try {
    const result = await fetch(new URL("/oauth2/token", issuer), {
      method: "POST",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(
            `${formEncode(clientId)}:${formEncode(clientSecret)}`,
          ).toString("base64"),
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    const data = await result.json().catch(() => null);
    if (
      !result.ok ||
      typeof data?.access_token !== "string" ||
      !data.access_token
    ) {
      const reason =
        data?.error === "invalid_grant"
          ? "grant"
          : data?.error === "invalid_client"
            ? "client"
            : "exchange";
      console.warn(
        "IAM token exchange failed",
        result.status,
        reason,
        data?.error ?? "invalid_response",
      );
      const failure = new URLSearchParams({
        auth_error: reason,
        auth_status: String(result.status),
      });
      if (
        typeof data?.error === "string" &&
        /^[a-z_]{1,40}$/.test(data.error)
      ) {
        failure.set("iam_error", data.error);
      }
      return finish("/?" + failure.toString());
    }
    const response = finish(returnTo);
    response.cookies.set("payment_session", data.access_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: Math.min(Number(data.expires_in) || 3600, 86400),
    });
    return response;
  } catch {
    return finish("/?auth_error=connection");
  }
}
