import type { NextRequest } from "next/server";
import { proxyPayment } from "@/lib/paymentProxy";

const path = "/api/store/avatar";

export function GET(request: NextRequest) {
  return proxyPayment(request, path);
}

export function PUT(request: NextRequest) {
  if (request.headers.get("Origin") !== request.nextUrl.origin) {
    return Response.json({ detail: "Could not verify this request." }, { status: 403 });
  }
  return proxyPayment(request, path);
}
