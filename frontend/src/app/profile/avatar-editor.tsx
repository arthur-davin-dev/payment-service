"use client";

import { useEffect, useState, type FormEvent } from "react";
import Image from "next/image";

const imageTypes = ["image/jpeg", "image/png", "image/webp"];

export function AvatarEditor({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const [selection, setSelection] = useState<{ file: File; preview: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = selection?.preview;

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function choosePhoto(file?: File) {
    setSelection(undefined);
    setError("");
    if (!file) return;
    if (!imageTypes.includes(file.type)) {
      setError("Choose a JPEG, PNG or WebP image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Choose a photo under 5 MB.");
      return;
    }
    setSelection({ file, preview: URL.createObjectURL(file) });
  }

  async function savePhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/store/avatar", {
        method: "PUT",
        body: selection.file,
      });
      if (response.ok) {
        onSaved();
      } else if (response.status === 401) {
        setError("Your session expired. Sign in again to change your photo.");
      } else {
        const result: { detail?: string } | null = await response.json().catch(() => null);
        setError(result?.detail ?? "Could not save your photo. Try again.");
      }
    } catch {
      setError("Could not save your photo. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="profile-form profile-photo-form" onSubmit={savePhoto}>
      <label>
        Choose a photo
        <input
          autoFocus
          type="file"
          accept={imageTypes.join(",")}
          aria-describedby="profile-photo-hint"
          disabled={busy}
          onChange={(event) => choosePhoto(event.currentTarget.files?.[0])}
        />
      </label>
      <p className="profile-hint" id="profile-photo-hint">JPEG, PNG or WebP up to 5 MB.</p>
      {preview && (
        <Image
          className="profile-photo-preview"
          src={preview}
          width={96}
          height={96}
          alt="Photo preview"
          unoptimized
        />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="profile-actions">
        <button className="primary" type="submit" disabled={!selection || busy}>
          {busy ? "Saving…" : "Save photo"}
        </button>
        <button className="profile-edit" type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
