import { cookies } from "next/headers";
import { NextRequest } from "next/server";

async function customerProfile(request: NextRequest) {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token)
    return Response.json({ detail: "Sign in is required" }, { status: 401 });

  const customerBase =
    process.env.CUSTOMER_SERVICE_URL ?? "http://localhost:8083";
  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  });
  if (request.method === "POST")
    headers.set("Content-Type", "application/json");

  try {
    const response = await fetch(new URL("/api/customers/me", customerBase), {
      method: request.method,
      headers,
      body: request.method === "POST" ? await request.text() : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json(
      { detail: "Customer Service is unavailable" },
      { status: 503 },
    );
  }
}

export const GET = customerProfile;

export function POST(request: NextRequest) {
  if (request.headers.get("Origin") !== request.nextUrl.origin) {
    return Response.json(
      { detail: "Could not verify this checkout request" },
      { status: 403 },
    );
  }
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return Response.json(
      { detail: "Customer profile must be sent as JSON" },
      { status: 415 },
    );
  }
  return customerProfile(request);
}
