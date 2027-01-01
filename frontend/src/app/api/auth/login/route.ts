import type { NextRequest } from "next/server";
import { startIamAuthorization } from "@/lib/iamAuth";

export async function GET(request: NextRequest) {
  const destination = request.nextUrl.searchParams.get("return_to") ?? "/";
  const returnTo =
    destination === "/profile" ||
    /^\/\?(?:order_id=[0-9a-f-]{36}|payment_id=[1-9][0-9]*)$/i.test(destination)
      ? destination
      : "/";
  return startIamAuthorization(returnTo);
}
