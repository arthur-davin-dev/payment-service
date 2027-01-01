"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Camera,
  Mail,
  Pencil,
  Phone,
  UserRound,
} from "lucide-react";
import { StoreLogo } from "@/components/StoreLogo";
import { AccountAvatar } from "@/components/store/AccountAvatar";
import { AvatarEditor } from "./avatar-editor";

type Profile = {
  name?: string;
  givenName?: string;
  familyName?: string;
  username?: string;
  email?: string;
  phoneNumber?: string | null;
  pictureUrl?: string | null;
};

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState("");
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [avatarRevision, setAvatarRevision] = useState(0);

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

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const form = new FormData(event.currentTarget);
    const givenName = String(form.get("givenName") ?? "").trim();
    const familyName = String(form.get("familyName") ?? "").trim();
    const phoneNumber = String(form.get("phoneNumber") ?? "").trim();
    const changes: { givenName?: string; familyName?: string; phoneNumber?: string } = {};
    if (givenName !== (profile?.givenName ?? "")) changes.givenName = givenName;
    if (familyName !== (profile?.familyName ?? "")) changes.familyName = familyName;
    if (phoneNumber !== (profile?.phoneNumber ?? "")) {
      changes.phoneNumber = phoneNumber;
    }
    if (!Object.keys(changes).length) {
      setEditing(false);
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      const response = await fetch("/api/auth/session", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      });
      if (response.status === 401) {
        setEditing(false);
        setSignedOut(true);
        setError("Your session expired. Sign in again to edit your profile.");
        return;
      }
      const result: { profile?: Profile; detail?: string } | null =
        await response.json().catch(() => null);
      if (!response.ok || !result?.profile) {
        setSaveError(result?.detail ?? "Could not save your profile. Try again.");
        return;
      }
      setProfile(result.profile);
      setEditing(false);
      setSaved("Profile saved.");
    } catch {
      setSaveError("Could not save your profile. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const name =
    profile?.name ||
    [profile?.givenName, profile?.familyName].filter(Boolean).join(" ") ||
    profile?.username ||
    "Customer";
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
          <StoreLogo />
          <Link className="profile-back" href="/">
            <ArrowLeft size={16} /> Back to shop
          </Link>
        </div>
      </header>
      <main className="profile-page">
        <p className="eyebrow">Your account</p>
        <h1>Your profile</h1>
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
              <AccountAvatar
                size={56}
                fallback={initials}
                pictureUrl={profile?.pictureUrl}
                revision={avatarRevision}
              />
              <div className="profile-person-copy">
                <h2>{name}</h2>
                {!editing && !editingAvatar && (
                  <button
                    className="profile-photo-toggle"
                    type="button"
                    onClick={() => {
                      setSaved("");
                      setEditingAvatar(true);
                    }}
                  >
                    <Camera size={15} /> Change photo
                  </button>
                )}
              </div>
              {!editing && !editingAvatar && (
                <button
                  className="profile-edit"
                  type="button"
                  onClick={() => {
                    setSaved("");
                    setSaveError("");
                    setEditing(true);
                  }}
                >
                  <Pencil size={15} /> Edit profile
                </button>
              )}
            </div>
            {editingAvatar && (
              <AvatarEditor
                onCancel={() => setEditingAvatar(false)}
                onSaved={() => {
                  setAvatarRevision((revision) => revision + 1);
                  setEditingAvatar(false);
                  setSaved("Profile photo saved.");
                }}
              />
            )}
            {editing ? (
              <form className="profile-form" onSubmit={saveProfile}>
                <div className="profile-name-fields">
                  <label>
                    First name
                    <input
                      autoFocus
                      autoComplete="given-name"
                      name="givenName"
                      maxLength={100}
                      required
                      disabled={saving}
                      defaultValue={profile?.givenName ?? ""}
                    />
                  </label>
                  <label>
                    Last name
                    <input
                      autoComplete="family-name"
                      name="familyName"
                      maxLength={100}
                      required
                      disabled={saving}
                      defaultValue={profile?.familyName ?? ""}
                    />
                  </label>
                </div>
                <label>
                  Phone number
                  <input
                    autoComplete="tel"
                    type="tel"
                    name="phoneNumber"
                    maxLength={30}
                    aria-describedby="profile-phone-hint"
                    disabled={saving}
                    defaultValue={profile?.phoneNumber ?? ""}
                  />
                </label>
                <p className="profile-hint" id="profile-phone-hint">
                  Include the country code, for example +855 12 345 678.
                </p>
                {saveError && <p role="alert">{saveError}</p>}
                <div className="profile-actions">
                  <button className="primary" type="submit" disabled={saving}>
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                  <button
                    className="profile-edit"
                    type="button"
                    disabled={saving}
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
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
                    <strong>{profile?.phoneNumber || "Not provided"}</strong>
                  </span>
                </div>
              </div>
            )}
            {saved && (
              <p role="status" className="profile-saved">
                {saved}
              </p>
            )}
          </section>
        )}
      </main>
    </>
  );
}
