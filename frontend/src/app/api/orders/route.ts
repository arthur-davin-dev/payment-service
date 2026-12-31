import { cookies } from "next/headers";

export async function POST(request: Request) {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token)
    return Response.json({ detail: "Sign in is required" }, { status: 401 });
  const base = process.env.ORDER_SERVICE_URL ?? "http://localhost:8081";
  try {
    const response = await fetch(new URL("/api/orders", base), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: await request.text(),
      cache: "no-store",
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ?? "application/json",
      },
    });
  } catch {
    return Response.json(
      { detail: "Order Service is unavailable" },
      { status: 503 },
    );
  }
}
