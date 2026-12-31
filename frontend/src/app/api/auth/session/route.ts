import { cookies } from "next/headers";

export async function GET() {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token) return Response.json({ authenticated: false }, { status: 401 });
  const iam = process.env.IAM_BASE_URL ?? "http://localhost:9000";
  try {
    const response = await fetch(new URL("/api/me", iam), {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok)
      return Response.json({ authenticated: false }, { status: 401 });
    return Response.json(
      { authenticated: true, profile: await response.json() },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch {
    return Response.json({ authenticated: false }, { status: 503 });
  }
}
