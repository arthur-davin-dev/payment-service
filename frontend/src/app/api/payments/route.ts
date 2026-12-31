import { proxyPayment } from "@/lib/paymentProxy";

export function POST(request: Request) {
  return proxyPayment(request, "/api/payments");
}
