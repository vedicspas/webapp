"use client";

import { useState } from "react";
import { lightboxChrome } from "@/components/spa/photoLightboxTheme";
import { useApi } from "@/lib/useApi";
import { toast } from "@/stores/toastStore";
import { useListingPhotoModeration } from "@/stores/listingPhotoModerationStore";

export function ReviewPhotoFlag({
  slug,
  photoId,
  variant = "overlay",
  canFlag: canFlagProp,
  canModerate: canModerateProp,
  flagged: flaggedProp,
}: {
  slug: string;
  photoId: number;
  variant?: "overlay" | "inline";
  canFlag?: boolean;
  canModerate?: boolean;
  flagged?: boolean;
}) {
  const { call } = useApi();
  const storeCanFlag = useListingPhotoModeration((s) => s.canFlag);
  const storeCanModerate = useListingPhotoModeration((s) => s.canModerate);
  const storeFlagged = useListingPhotoModeration((s) => s.flaggedPhotoIds.includes(photoId));
  const hidden = useListingPhotoModeration((s) => s.hiddenPhotoIds.includes(photoId));
  const markFlagged = useListingPhotoModeration((s) => s.markFlagged);
  const markHidden = useListingPhotoModeration((s) => s.markHidden);
  const [busy, setBusy] = useState(false);
  const [localFlagged, setLocalFlagged] = useState(false);
  const [localHidden, setLocalHidden] = useState(false);

  const canFlag = canFlagProp ?? storeCanFlag;
  const canModerate = canModerateProp ?? storeCanModerate;
  const flagged = localFlagged || (flaggedProp ?? storeFlagged);

  if (hidden || localHidden || (!canFlag && !canModerate)) return null;

  async function flag() {
    if (!window.confirm("Flag this photo as inappropriate? An admin will review it. The photo stays visible until then.")) {
      return;
    }
    setBusy(true);
    try {
      await call(`/spas/${slug}/review-photos/${photoId}/flag`, { method: "POST" });
      markFlagged(photoId);
      setLocalFlagged(true);
      toast("Photo flagged for admin review.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not flag photo", "error");
    } finally {
      setBusy(false);
    }
  }

  async function hide() {
    if (!window.confirm("Take this photo down? It will be hidden from the listing and reviews. The review itself stays.")) {
      return;
    }
    setBusy(true);
    try {
      await call(`/admin/review-photos/${photoId}/hide`, { method: "POST" });
      markHidden(photoId);
      setLocalHidden(true);
      toast("Photo taken down.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not take down photo", "error");
    } finally {
      setBusy(false);
    }
  }

  const chrome = lightboxChrome();
  const wrap =
    variant === "overlay"
      ? "absolute inset-x-0 bottom-0 flex flex-wrap justify-end gap-1 bg-gradient-to-t from-black/70 to-transparent p-1.5"
      : "flex flex-wrap gap-2";
  const pill =
    variant === "overlay" ? "rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium" : chrome.flagInline;

  return (
    <div className={wrap}>
      {canFlag ? (
        flagged ? (
          <span className={`${pill} text-amber-800 ${variant === "inline" ? "border-amber-300/50" : ""}`}>
            Flagged
          </span>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void flag();
            }}
            className={`${pill} text-red-800 disabled:opacity-60 ${variant === "overlay" ? "hover:bg-white" : ""}`}
          >
            Flag
          </button>
        )
      ) : null}
      {canModerate ? (
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void hide();
          }}
          className={`${pill} text-red-900 disabled:opacity-60 ${variant === "overlay" ? "hover:bg-white" : ""}`}
        >
          Take down
        </button>
      ) : null}
    </div>
  );
}
