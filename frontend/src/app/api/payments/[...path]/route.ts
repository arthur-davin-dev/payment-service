import { proxyPayment } from "@/lib/paymentProxy";

async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const target = path.join("/");
  const allowed =
    request.method === "GET"
      ? /^(?:[0-9]+(?:\/qr(?:\/data)?)?|orders\/[0-9a-f-]{36}\/active)$/i
      : /^(?:[0-9]+\/(?:check|cancel)|check-batch)$/;
  if (!allowed.test(target))
    return Response.json({ detail: "Unknown payment route" }, { status: 404 });
  return proxyPayment(request, "/api/payments/" + target);
}

export const GET = proxy;
export const POST = proxy;
