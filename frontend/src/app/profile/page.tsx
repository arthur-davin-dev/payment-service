"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CircleUserRound,
  Mail,
  Phone,
  UserRound,
} from "lucide-react";

type Profile = {
  name?: string;
  givenName?: string;
  familyName?: string;
  username?: string;
  email?: string;
  phoneNumber?: string;
};

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          if (active) setSignedOut(response.status === 401);
          throw new Error(
            response.status === 401
              ? "Sign in to view your profile."
              : "Profile is temporarily unavailable.",
          );
        }
        const data = (await response.json()) as { profile?: Profile };
        if (active) setProfile(data.profile ?? {});
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error
              ? reason.message
              : "Profile is temporarily unavailable.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const name =
    profile?.name ||
    [profile?.givenName, profile?.familyName].filter(Boolean).join(" ") ||
    profile?.username ||
    "Side A customer";
  const initials =
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "S";

  return (
    <>
      <header className="store-header">
        <div className="store-nav">
          <Link className="brand" href="/">
            Side A <span>Records</span>
          </Link>
          <Link className="profile-back" href="/">
            <ArrowLeft size={16} /> Back to shop
          </Link>
        </div>
      </header>
      <main className="profile-page">
        <p className="eyebrow">Your account</p>
        <h1>Your profile</h1>
        <p className="profile-intro">
          Your details for Side A Records checkout.
        </p>
        {loading ? (
          <p role="status" className="profile-message">
            Loading your profile…
          </p>
        ) : error ? (
          <section className="profile-card">
            <p role="alert">{error}</p>
            {signedOut && (
              <a
                className="primary"
                href="/api/auth/login?return_to=%2Fprofile"
              >
                Sign in to view profile
              </a>
            )}
            {!signedOut && (
              <button
                className="profile-retry"
                type="button"
                onClick={() => window.location.reload()}
              >
                Try again
              </button>
            )}
          </section>
        ) : (
          <section className="profile-card" aria-label="Profile details">
            <div className="profile-person">
              <div className="profile-avatar" aria-hidden="true">
                {initials}
              </div>
              <div>
                <h2>{name}</h2>
                <p>
                  {profile?.email || profile?.username || "Signed-in customer"}
                </p>
              </div>
              <CircleUserRound
                className="profile-mark"
                size={24}
                aria-hidden="true"
              />
            </div>
            <div className="profile-details">
              <div>
                <Mail size={18} />
                <span>
                  <small>Email address</small>
                  <strong>{profile?.email || "Not provided"}</strong>
                </span>
              </div>
              <div>
                <UserRound size={18} />
                <span>
                  <small>Username</small>
                  <strong>{profile?.username || "Not provided"}</strong>
                </span>
              </div>
              <div>
                <Phone size={18} />
                <span>
                  <small>Phone number</small>
                  <strong>
                    {profile?.phoneNumber || "Add a number at checkout"}
                  </strong>
                </span>
              </div>
            </div>
          </section>
        )}
      </main>
    </>
  );
}
