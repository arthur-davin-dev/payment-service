import { cookies } from "next/headers";

export async function GET(
  _request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token)
    return Response.json({ detail: "Sign in is required" }, { status: 401 });
  const { orderId } = await context.params;
  const base = process.env.ORDER_SERVICE_URL ?? "http://localhost:8081";
  try {
    const response = await fetch(
      new URL(`/api/orders/${encodeURIComponent(orderId)}`, base),
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      },
    );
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
