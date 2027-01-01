"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";

export function AccountAvatar({
  size,
  fallback,
  pictureUrl,
  revision = 0,
}: {
  size: number;
  fallback: ReactNode;
  pictureUrl?: string | null;
  revision?: number;
}) {
  const uploaded = `/api/store/avatar?v=${revision}`;
  const identity =
    pictureUrl && /^https?:\/\//i.test(pictureUrl) ? pictureUrl : null;
  const [missingUpload, setMissingUpload] = useState<string>();
  const [missingIdentity, setMissingIdentity] = useState<string>();
  const [loaded, setLoaded] = useState<string>();
  const source =
    missingUpload !== uploaded
      ? uploaded
      : identity !== missingIdentity ? identity : null;

  return (
    <span
      className="account-avatar"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {source !== loaded && fallback}
      {source && (
        <Image
          key={source}
          src={source}
          alt=""
          width={size}
          height={size}
          unoptimized
          referrerPolicy="no-referrer"
          style={{ visibility: loaded === source ? "visible" : "hidden" }}
          onLoad={() => setLoaded(source)}
          onError={() => {
            if (source === uploaded) setMissingUpload(source);
            else setMissingIdentity(source);
          }}
        />
      )}
    </span>
  );
}
