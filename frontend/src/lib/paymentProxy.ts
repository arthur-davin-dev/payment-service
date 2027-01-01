import { cookies } from "next/headers";

export async function proxyPayment(request: Request, path: string) {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token)
    return Response.json({ detail: "Sign in is required" }, { status: 401 });

  const backend = process.env.PAYMENT_API_URL ?? "http://127.0.0.1:8000";
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers.set("Content-Type", contentType);
  try {
    const response = await fetch(new URL(path, backend), {
      method: request.method,
      headers,
      ...(request.method === "PUT"
        ? { body: request.body, duplex: "half" as const }
        : { body: request.method === "POST" ? await request.text() : undefined }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "Content-Type":
          response.headers.get("Content-Type") ?? "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { detail: "Payment Service is unavailable" },
      { status: 503 },
    );
  }
}
