import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

type ProfileChanges = { givenName?: string; familyName?: string; phoneNumber?: string };

async function accountProfile(changes?: ProfileChanges) {
  const token = (await cookies()).get("payment_session")?.value;
  if (!token) return Response.json({ authenticated: false }, { status: 401 });
  const iam = process.env.IAM_BASE_URL ?? "http://localhost:9000";
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (changes) headers.set("Content-Type", "application/json");

  try {
    const response = await fetch(new URL("/api/me", iam), {
      method: changes ? "PATCH" : "GET",
      headers,
      body: changes ? JSON.stringify(changes) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401)
      return Response.json({ authenticated: false }, { status: 401 });
    if (!response.ok) {
      if (changes && response.status === 409) {
        return Response.json(
          { detail: "This phone number is already in use." },
          { status: 409 },
        );
      }
      return Response.json(
        {
          detail: changes
            ? "Could not save your profile."
            : "Profile is temporarily unavailable.",
        },
        { status: response.status >= 500 ? 503 : response.status },
      );
    }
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

export function GET() {
  return accountProfile();
}

export async function PATCH(request: NextRequest) {
  if (request.headers.get("Origin") !== request.nextUrl.origin) {
    return Response.json(
      { detail: "Could not verify this request." },
      { status: 403 },
    );
  }
  const contentType = request.headers.get("Content-Type")?.split(";")[0].trim();
  if (contentType !== "application/json") {
    return Response.json(
      { detail: "Send profile changes as JSON." },
      { status: 415 },
    );
  }

  const data: unknown = await request.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return Response.json({ detail: "Invalid profile changes." }, { status: 400 });
  }

  const { givenName, familyName, phoneNumber } = data as Record<string, unknown>;
  const changes: ProfileChanges = {};
  if (givenName !== undefined) {
    const name = typeof givenName === "string" ? givenName.trim() : "";
    if (!name || name.length > 100) {
      return Response.json(
        { detail: "Enter a first name up to 100 characters." },
        { status: 422 },
      );
    }
    changes.givenName = name;
  }
  if (familyName !== undefined) {
    const name = typeof familyName === "string" ? familyName.trim() : "";
    if (!name || name.length > 100) {
      return Response.json(
        { detail: "Enter a last name up to 100 characters." },
        { status: 422 },
      );
    }
    changes.familyName = name;
  }
  if (phoneNumber !== undefined) {
    const input = typeof phoneNumber === "string" ? phoneNumber.trim() : null;
    const phone = input?.replace(/[\s()-]/g, "") ?? "";
    if (input === null || (input && !/^\+[1-9][0-9]{6,14}$/.test(phone))) {
      return Response.json(
        { detail: "Enter a phone number with the country code, such as +855 12 345 678." },
        { status: 422 },
      );
    }
    changes.phoneNumber = phone;
  }
  if (!Object.keys(changes).length) {
    return Response.json({ detail: "No profile changes to save." }, { status: 400 });
  }
  return accountProfile(changes);
}
