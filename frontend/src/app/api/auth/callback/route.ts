import { NextRequest, NextResponse } from "next/server";
import {
  flowCookieOptions,
  iamClientId,
  iamIssuer,
  iamLogoutUrl,
  iamRedirectUri,
  logoutHintCookie,
  logoutHintCookieOptions,
  sessionCookieOptions,
} from "@/lib/iamAuth";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = params.get("state");
  const validState = state && /^[A-Za-z0-9_-]{32}$/.test(state);
  const logout = validState && request.cookies.has("iam_logout_flow_" + state);
  const flowCookie = validState
    ? (logout ? "iam_logout_flow_" : "iam_flow_") + state
    : undefined;
  const flow = flowCookie ? request.cookies.get(flowCookie)?.value : undefined;
  const [verifier, destination = "/"] = flow?.split("|", 2) ?? [];
  const returnTo =
    destination === "/profile" ||
    /^\/\?(?:order_id=[0-9a-f-]{36}|payment_id=[1-9][0-9]*)$/i.test(destination)
      ? destination
      : "/";
  function finish(path: string | URL) {
    const response = NextResponse.redirect(new URL(path, request.url));
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    if (flowCookie) {
      response.cookies.set(flowCookie, "", {
        ...flowCookieOptions,
        maxAge: 0,
      });
    }
    return response;
  }

  if (!verifier) return finish("/?auth_error=expired");
  if (logout && params.get("error") === "login_required") return finish("/");
  if (params.get("error") === "access_denied")
    return finish("/?auth_error=cancelled");
  if (!code || params.has("error")) return finish("/?auth_error=authorization");
  const clientSecret = process.env.IAM_CLIENT_SECRET;
  if (!clientSecret) return finish("/?auth_error=client");

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: iamRedirectUri,
    code_verifier: verifier,
  });
  const formEncode = (value: string) =>
    new URLSearchParams({ value }).toString().slice("value=".length);
  try {
    const result = await fetch(new URL("/oauth2/token", iamIssuer), {
      method: "POST",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(
            `${formEncode(iamClientId)}:${formEncode(clientSecret)}`,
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
    const idToken = typeof data.id_token === "string" ? data.id_token : "";
    if (logout) {
      return finish(idToken ? iamLogoutUrl(idToken) : "/?auth_error=exchange");
    }

    const response = finish(returnTo);
    const maxAge = Math.min(Number(data.expires_in) || 3600, 86400);
    response.cookies.set("payment_session", data.access_token, {
      ...sessionCookieOptions,
      maxAge,
    });
    response.cookies.set(logoutHintCookie, idToken, {
      ...logoutHintCookieOptions,
      maxAge: idToken ? maxAge : 0,
    });
    return response;
  } catch {
    return finish("/?auth_error=connection");
  }
}
