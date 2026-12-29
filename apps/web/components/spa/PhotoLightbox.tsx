"use client";

import { useEffect, type ReactNode } from "react";
import { resolvePhotoSrc } from "@/components/RemotePhoto";
import { ReviewPhotoFlag } from "@/components/spa/ReviewPhotoFlag";
import { lightboxChrome } from "@/components/spa/photoLightboxTheme";

export type LightboxPhoto = {
  key: string;
  url: string;
  caption: string;
  subtitle?: string;
  photoId?: number;
  traveller?: boolean;
};

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      {dir === "left" ? <path d="M15 5l-7 7 7 7" /> : <path d="M9 5l7 7-7 7" />}
    </svg>
  );
}

const arrowBtn =
  "grid h-10 w-10 place-items-center rounded-full bg-white text-veda-900 shadow-md ring-1 ring-black/10 hover:bg-veda-50";

export function LightboxShell({
  label,
  zIndex,
  onBackdrop,
  children,
}: {
  label: string;
  zIndex: number;
  onBackdrop: () => void;
  children: ReactNode;
}) {
  const chrome = lightboxChrome();
  return (
    <div
      className={chrome.overlay}
      style={{ zIndex }}
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <button type="button" className="absolute inset-0 cursor-default" aria-label="Close" onClick={onBackdrop} />
      <div className={chrome.panel}>{children}</div>
    </div>
  );
}

export function PhotoLightbox({
  items,
  currentKey,
  onCurrentKey,
  onClose,
  onBackToAlbum,
  spaName,
  slug,
  zIndex = 81,
}: {
  items: LightboxPhoto[];
  currentKey: string;
  onCurrentKey: (key: string) => void;
  onClose: () => void;
  onBackToAlbum?: () => void;
  spaName: string;
  slug?: string;
  zIndex?: number;
}) {
  const chrome = lightboxChrome();
  const current = items.find((p) => p.key === currentKey) ?? items[0];
  const idx = Math.max(0, items.findIndex((p) => p.key === current?.key));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (onBackToAlbum) onBackToAlbum();
        else onClose();
      }
      if (items.length < 2) return;
      if (e.key === "ArrowRight") onCurrentKey(items[(idx + 1) % items.length]?.key ?? currentKey);
      if (e.key === "ArrowLeft") onCurrentKey(items[(idx - 1 + items.length) % items.length]?.key ?? currentKey);
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [currentKey, idx, items, onBackToAlbum, onClose, onCurrentKey]);

  if (!current) return null;

  return (
    <LightboxShell label="Photo viewer" zIndex={zIndex} onBackdrop={onBackToAlbum ?? onClose}>
      <div className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${chrome.header}`}>
        {onBackToAlbum ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-full border-2 border-veda-800 bg-white px-5 py-2 text-sm font-medium text-veda-900 hover:bg-veda-50"
            onClick={onBackToAlbum}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
            Back to album
          </button>
        ) : (
          <span className="font-medium">{current.caption || spaName}</span>
        )}
        <button type="button" aria-label="Close" className={chrome.close} onClick={onClose}>
          Close
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 py-2">
        {items.length > 1 ? (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              className={`${arrowBtn} absolute left-3 top-1/2 z-10 -translate-y-1/2`}
              onClick={() => onCurrentKey(items[(idx - 1 + items.length) % items.length]?.key ?? current.key)}
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              className={`${arrowBtn} absolute right-3 top-1/2 z-10 -translate-y-1/2`}
              onClick={() => onCurrentKey(items[(idx + 1) % items.length]?.key ?? current.key)}
            >
              <Chevron dir="right" />
            </button>
          </>
        ) : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolvePhotoSrc(current.url)}
          alt={current.caption || spaName}
          className="max-h-full max-w-full object-contain"
        />
      </div>
      <div className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm ${chrome.header}`}>
        <div>
          {current.caption ? <p className="font-medium">{current.caption}</p> : null}
          {current.subtitle ? <p className={chrome.muted}>{current.subtitle}</p> : null}
        </div>
        {current.traveller && current.photoId != null && slug ? (
          <ReviewPhotoFlag slug={slug} photoId={current.photoId} variant="inline" />
        ) : null}
      </div>
    </LightboxShell>
  );
}
