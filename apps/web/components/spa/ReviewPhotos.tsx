"use client";

import { useState } from "react";
import type { ReviewPhoto } from "@vedic/shared";
import { RemotePhoto } from "@/components/RemotePhoto";
import { PhotoLightbox } from "@/components/spa/PhotoLightbox";
import { ReviewPhotoFlag } from "@/components/spa/ReviewPhotoFlag";
import { useListingPhotoModeration } from "@/stores/listingPhotoModerationStore";

export function ReviewPhotos({
  slug,
  photos,
  authorName,
  canFlag,
  canModerate,
}: {
  slug: string;
  photos: ReviewPhoto[];
  authorName?: string;
  canFlag?: boolean;
  canModerate?: boolean;
}) {
  const hiddenPhotoIds = useListingPhotoModeration((s) => s.hiddenPhotoIds);
  const visible = photos.filter((p) => !hiddenPhotoIds.includes(p.id));
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  if (visible.length === 0) return null;
  const items = visible.map((photo) => ({
    key: `r-${photo.id}`,
    url: photo.url,
    caption: photo.alt || "",
    subtitle: authorName ? `Patient photo · ${authorName}` : "Patient photo",
    photoId: photo.id,
    traveller: true,
    flagged: photo.flagged,
  }));
  return (
    <>
      <div className="mt-3 flex gap-2 overflow-x-auto overflow-y-hidden">
        {visible.map((photo) => (
          <div key={photo.id} className="relative h-24 w-32 shrink-0 overflow-hidden rounded-lg">
            <button
              type="button"
              className="relative h-full w-full cursor-zoom-in overflow-hidden rounded-lg"
              aria-label={photo.alt || "Open photo"}
              onClick={() => setCurrentKey(`r-${photo.id}`)}
            >
              <RemotePhoto
                src={photo.url}
                alt={photo.alt || ""}
                className="h-full w-full object-cover"
                loading="lazy"
              />
            </button>
            <ReviewPhotoFlag
              slug={slug}
              photoId={photo.id}
              canFlag={canFlag}
              canModerate={canModerate}
              flagged={photo.flagged}
            />
          </div>
        ))}
      </div>
      {currentKey ? (
        <PhotoLightbox
          items={items}
          currentKey={currentKey}
          onCurrentKey={(key) => setCurrentKey(key)}
          onClose={() => setCurrentKey(null)}
          spaName={authorName ? `${authorName}'s photo` : "Review photo"}
          slug={slug}
          canFlag={canFlag}
          canModerate={canModerate}
        />
      ) : null}
    </>
  );
}
