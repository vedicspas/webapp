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
  flagged?: boolean;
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
  variant = "album",
}: {
  label: string;
  zIndex: number;
  onBackdrop: () => void;
  children: ReactNode;
  variant?: "album" | "viewer";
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
      <div className={variant === "viewer" ? chrome.viewerPanel : chrome.panel}>{children}</div>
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
  canFlag,
  canModerate,
}: {
  items: LightboxPhoto[];
  currentKey: string;
  onCurrentKey: (key: string) => void;
  onClose: () => void;
  onBackToAlbum?: () => void;
  spaName: string;
  slug?: string;
  zIndex?: number;
  canFlag?: boolean;
  canModerate?: boolean;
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
    <LightboxShell label="Photo viewer" zIndex={zIndex} onBackdrop={onBackToAlbum ?? onClose} variant="viewer">
      <div className={`flex shrink-0 items-center justify-between gap-3 px-3 py-2 text-sm sm:px-4 sm:py-3 ${chrome.header}`}>
        {onBackToAlbum ? (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-full border-2 border-veda-800 bg-white px-4 py-1.5 text-sm font-medium text-veda-900 hover:bg-veda-50 sm:px-5 sm:py-2"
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
      <div className="relative min-h-0 min-w-0 flex-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={resolvePhotoSrc(current.url)}
          alt={current.caption || spaName}
          className="absolute inset-0 h-full w-full object-contain"
        />
        {items.length > 1 ? (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              className={`${arrowBtn} absolute left-2 top-1/2 z-10 -translate-y-1/2 sm:left-3`}
              onClick={() => onCurrentKey(items[(idx - 1 + items.length) % items.length]?.key ?? current.key)}
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              className={`${arrowBtn} absolute right-2 top-1/2 z-10 -translate-y-1/2 sm:right-3`}
              onClick={() => onCurrentKey(items[(idx + 1) % items.length]?.key ?? current.key)}
            >
              <Chevron dir="right" />
            </button>
          </>
        ) : null}
      </div>
      <div className={`flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm ${chrome.header}`}>
        <div>
          {current.caption ? <p className="font-medium">{current.caption}</p> : null}
          {current.subtitle ? <p className={chrome.muted}>{current.subtitle}</p> : null}
        </div>
        {current.traveller && current.photoId != null && slug ? (
          <ReviewPhotoFlag
            slug={slug}
            photoId={current.photoId}
            variant="inline"
            canFlag={canFlag}
            canModerate={canModerate}
            flagged={current.flagged}
          />
        ) : null}
      </div>
    </LightboxShell>
  );
}
