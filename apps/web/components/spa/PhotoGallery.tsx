"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ListingPhoto, ListingPhotoCounts, ListingPhotoPage, SpaPhoto } from "@vedic/shared";
import { RemotePhoto } from "@/components/RemotePhoto";
import { LightboxShell, PhotoLightbox } from "@/components/spa/PhotoLightbox";
import { lightboxChrome } from "@/components/spa/photoLightboxTheme";
import { WishlistButton } from "@/components/WishlistButton";
import { useApi } from "@/lib/useApi";
import { useListingPhotoModeration } from "@/stores/listingPhotoModerationStore";

const CAROUSEL_LIMIT = 8;
const PAGE_SIZE = 24;

function useVisibleCount() {
  const [count, setCount] = useState(1);
  useEffect(() => {
    const lg = window.matchMedia("(min-width: 1024px)");
    const sm = window.matchMedia("(min-width: 640px)");
    const update = () => setCount(lg.matches ? 3 : sm.matches ? 2 : 1);
    update();
    lg.addEventListener("change", update);
    sm.addEventListener("change", update);
    return () => {
      lg.removeEventListener("change", update);
      sm.removeEventListener("change", update);
    };
  }, []);
  return count;
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      {dir === "left" ? <path d="M15 5l-7 7 7 7" /> : <path d="M9 5l7 7-7 7" />}
    </svg>
  );
}

const arrowBtn =
  "grid h-10 w-10 place-items-center rounded-full bg-white/90 text-veda-900 shadow-md hover:bg-white";

function clinicToListing(photo: SpaPhoto): ListingPhoto {
  return {
    key: `m-${photo.id}`,
    photoId: photo.id,
    source: "management",
    url: photo.url,
    caption: photo.title || photo.alt || "",
    categoryId: photo.categoryId ?? null,
    categoryName: photo.categoryName ?? null,
    postedAt: null,
    authorName: null,
    reviewId: null,
  };
}

type Chip = "all" | "other" | number;
type Source = "all" | "management" | "travellers";

function chipQuery(chip: Chip): string {
  if (chip === "all") return "all";
  if (chip === "other") return "other";
  return String(chip);
}

const SOURCE_TABS: Array<{ id: Source; label: string }> = [
  { id: "all", label: "All photos" },
  { id: "management", label: "From management" },
  { id: "travellers", label: "From patients" },
];

export function PhotoGallery({
  photos,
  spaName,
  spaId,
  slug,
}: {
  photos: SpaPhoto[];
  spaName: string;
  spaId: number;
  slug: string;
}) {
  const visible = useVisibleCount();
  const { call, token } = useApi();
  const setFromGallery = useListingPhotoModeration((s) => s.setFromGallery);
  const hiddenPhotoIds = useListingPhotoModeration((s) => s.hiddenPhotoIds);

  const [start, setStart] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [albumOpen, setAlbumOpen] = useState(false);
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [source, setSource] = useState<Source>("all");
  const [chip, setChip] = useState<Chip>("all");
  const [carouselItems, setCarouselItems] = useState<ListingPhoto[]>(() =>
    photos.map(clinicToListing).slice(0, CAROUSEL_LIMIT)
  );
  const [items, setItems] = useState<ListingPhoto[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(photos.length);
  const [counts, setCounts] = useState<ListingPhotoCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const hideTraveller = useCallback(
    (list: ListingPhoto[]) =>
      list.filter((p) => p.source !== "traveller" || !hiddenPhotoIds.includes(p.photoId)),
    [hiddenPhotoIds]
  );
  const visibleItems = useMemo(() => hideTraveller(items), [hideTraveller, items]);
  const carousel = useMemo(
    () => hideTraveller(carouselItems).slice(0, CAROUSEL_LIMIT),
    [carouselItems, hideTraveller]
  );
  const maxStart = Math.max(0, carousel.length - visible);
  const canSlide = carousel.length > visible;
  const current = currentKey
    ? visibleItems.find((p) => p.key === currentKey) ??
      carousel.find((p) => p.key === currentKey) ??
      null
    : null;

  const applyPage = useCallback(
    (data: ListingPhotoPage, mode: "replace" | "append") => {
      setFromGallery(slug, {
        canFlag: data.canFlag,
        canModerate: data.canModerate,
        flaggedPhotoIds: data.flaggedPhotoIds,
      });
      setCounts(data.counts);
      setTotal(data.total);
      setPage(data.page);
      setItems((prev) => {
        const next = mode === "append" ? [...prev, ...data.items] : data.items;
        const seen = new Set<string>();
        return next.filter((p) => {
          if (seen.has(p.key)) return false;
          seen.add(p.key);
          return true;
        });
      });
    },
    [setFromGallery, slug]
  );

  const fetchPage = useCallback(
    async (opts: { source: Source; chip: Chip; page: number; mode: "replace" | "append" }) => {
      const data = await call<ListingPhotoPage>(
        `/spas/${slug}/photos?page=${opts.page}&pageSize=${PAGE_SIZE}&source=${opts.source}&category=${chipQuery(opts.chip)}`
      );
      applyPage(data, opts.mode);
    },
    [applyPage, call, slug]
  );

  useEffect(() => {
    let cancelled = false;
    call<ListingPhotoPage>(`/spas/${slug}/photos?page=1&pageSize=${CAROUSEL_LIMIT}&category=all`)
      .then((data) => {
        if (cancelled) return;
        setFromGallery(slug, {
          canFlag: data.canFlag,
          canModerate: data.canModerate,
          flaggedPhotoIds: data.flaggedPhotoIds,
        });
        setCounts(data.counts);
        setCarouselItems(data.items);
      })
      .catch(() => {
        if (!cancelled) setCarouselItems(photos.map(clinicToListing).slice(0, CAROUSEL_LIMIT));
      });
    return () => {
      cancelled = true;
    };
  }, [call, photos, setFromGallery, slug, token]);

  useEffect(() => {
    if (!albumOpen) return;
    let cancelled = false;
    setLoading(true);
    fetchPage({ source, chip, page: 1, mode: "replace" })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [albumOpen, chip, fetchPage, source, token]);

  const go = useCallback(
    (delta: number) => {
      setStart((currentStart) => {
        if (!canSlide) return 0;
        const next = currentStart + delta;
        if (next < 0) return maxStart;
        if (next > maxStart) return 0;
        return next;
      });
    },
    [canSlide, maxStart]
  );

  useEffect(() => {
    setStart((currentStart) => Math.min(currentStart, maxStart));
  }, [maxStart]);

  useEffect(() => {
    if (!canSlide || hovering || albumOpen || currentKey !== null) return;
    const timer = window.setInterval(() => go(1), 4500);
    return () => window.clearInterval(timer);
  }, [canSlide, hovering, albumOpen, currentKey, go]);

  const hasMore = items.length < total && !loading;

  useEffect(() => {
    if (!albumOpen || !hasMore || loadingMore) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting) return;
        setLoadingMore(true);
        fetchPage({ source, chip, page: page + 1, mode: "append" }).finally(() => setLoadingMore(false));
      },
      { rootMargin: "240px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [albumOpen, chip, fetchPage, hasMore, loadingMore, page, source]);

  const closeAlbum = useCallback(() => {
    setCurrentKey(null);
    setAlbumOpen(false);
    setSource("all");
    setChip("all");
  }, []);

  useEffect(() => {
    if (!albumOpen || currentKey !== null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAlbum();
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [albumOpen, closeAlbum, currentKey]);

  if (carousel.length === 0 && photos.length === 0 && (counts?.all ?? 0) === 0) {
    return null;
  }

  const gap = 8;
  const sourceCount = (id: Source) => {
    if (!counts) return id === "all" ? photos.length : 0;
    if (id === "all") return counts.all;
    if (id === "management") return counts.management;
    return counts.travellers;
  };
  const uncategorizedManagement = Math.max(0, (counts?.other ?? 0) - (counts?.travellers ?? 0));
  const allChipCount =
    source === "management" ? (counts?.management ?? 0) : source === "travellers" ? (counts?.travellers ?? 0) : (counts?.all ?? photos.length);
  const otherChipCount = source === "management" ? uncategorizedManagement : source === "all" ? (counts?.other ?? 0) : 0;
  const chips: Array<{ id: Chip; label: string; count: number }> =
    source === "travellers"
      ? []
      : [
          { id: "all", label: "All photos", count: allChipCount },
          ...(counts?.categories ?? [])
            .filter((c) => c.count > 0)
            .map((c) => ({ id: c.id as Chip, label: c.name, count: c.count })),
          ...(otherChipCount > 0 ? [{ id: "other" as Chip, label: "Other", count: otherChipCount }] : []),
        ];

  function selectSource(next: Source) {
    setSource(next);
    setChip("all");
  }

  function openAlbum() {
    setAlbumOpen(true);
    setCurrentKey(null);
  }

  const chrome = lightboxChrome();

  return (
    <>
      <div
        className="relative mt-5 overflow-hidden rounded-2xl"
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
      >
        <div
          className="flex w-full transition-transform duration-500 ease-out"
          style={{
            gap,
            transform: `translateX(calc(-${start} * ((100% - ${(visible - 1) * gap}px) / ${visible} + ${gap}px)))`,
          }}
        >
          {carousel.map((photo, i) => (
            <button
              key={photo.key}
              type="button"
              onClick={openAlbum}
              className="relative aspect-[4/3] shrink-0 overflow-hidden rounded-2xl"
              style={{ width: `calc((100% - ${(visible - 1) * gap}px) / ${visible})` }}
              aria-label={`View ${photo.caption || spaName} full size`}
            >
              <RemotePhoto
                src={photo.url}
                alt={photo.caption || spaName}
                className="h-full w-full object-cover"
                loading={i < visible ? "eager" : "lazy"}
                fetchPriority={i === 0 ? "high" : "low"}
              />
              {photo.caption ? (
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-3 pb-2.5 pt-8 text-left text-sm font-medium text-white">
                  {photo.caption}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {canSlide ? (
          <>
            <button
              type="button"
              aria-label="Previous photos"
              className={`${arrowBtn} absolute left-3 top-1/2 z-10 -translate-y-1/2`}
              onClick={() => go(-1)}
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              aria-label="Next photos"
              className={`${arrowBtn} absolute right-3 top-1/2 z-10 -translate-y-1/2`}
              onClick={() => go(1)}
            >
              <Chevron dir="right" />
            </button>
          </>
        ) : null}

        <WishlistButton spaId={spaId} className="absolute right-3 top-3 z-20" />
        {(counts?.all ?? photos.length) > carousel.length ? (
          <button
            type="button"
            onClick={openAlbum}
            className="absolute bottom-3 right-3 z-20 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/80"
          >
            All photos ({counts?.all ?? photos.length})
          </button>
        ) : carousel.length > 0 ? (
          <button
            type="button"
            onClick={openAlbum}
            className="absolute bottom-3 right-3 z-20 rounded-full bg-black/70 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/80"
          >
            View photos
          </button>
        ) : null}
      </div>

      {albumOpen ? (
        <LightboxShell label="Photo album" zIndex={80} onBackdrop={closeAlbum}>
          <div className={`flex items-center justify-between gap-3 px-4 py-3 text-sm ${chrome.header}`}>
            <p className="font-medium">All photos ({counts?.all ?? photos.length})</p>
            <button type="button" aria-label="Close" className={chrome.close} onClick={closeAlbum}>
              Close
            </button>
          </div>
          <nav className="flex gap-5 overflow-x-auto px-4 pb-2 text-sm" aria-label="Photo source">
            {SOURCE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => selectSource(tab.id)}
                className={`shrink-0 pb-1 ${source === tab.id ? chrome.tabActive : chrome.tabIdle}`}
              >
                {tab.label} ({sourceCount(tab.id)})
              </button>
            ))}
          </nav>
          {chips.length > 0 ? (
            <div className="flex gap-2 overflow-x-auto px-4 py-3">
              {chips.map((c) => (
                <button
                  key={String(c.id)}
                  type="button"
                  onClick={() => setChip(c.id)}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                    chip === c.id ? chrome.chipActive : chrome.chipIdle
                  }`}
                >
                  {c.label} ({c.count})
                </button>
              ))}
            </div>
          ) : (
            <div className="h-3" />
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visibleItems.map((photo) => (
                <button
                  key={photo.key}
                  type="button"
                  onClick={() => setCurrentKey(photo.key)}
                  className="relative aspect-[4/3] overflow-hidden rounded-lg"
                  aria-label={photo.caption || spaName}
                >
                  <RemotePhoto
                    src={photo.url}
                    alt={photo.caption || spaName}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
            {hasMore ? (
              <div ref={sentinelRef} className={`py-6 text-center text-sm ${chrome.empty}`}>
                {loadingMore ? "Loading more…" : "Scroll for more"}
              </div>
            ) : null}
            {visibleItems.length === 0 && !loading ? (
              <p className={`py-10 text-center text-sm ${chrome.empty}`}>
                {source === "travellers" ? "No patient photos yet." : "No photos in this category yet."}
              </p>
            ) : null}
          </div>
        </LightboxShell>
      ) : null}

      {current ? (
        <PhotoLightbox
          items={(visibleItems.some((p) => p.key === current.key) ? visibleItems : [current, ...visibleItems]).map((p) => ({
            key: p.key,
            url: p.url,
            caption: p.caption,
            subtitle:
              p.source === "traveller"
                ? `Patient photo${p.authorName ? ` · ${p.authorName}` : ""}`
                : p.categoryName || "Clinic photo",
            photoId: p.photoId,
            traveller: p.source === "traveller",
          }))}
          currentKey={current.key}
          onCurrentKey={(key) => setCurrentKey(key)}
          onClose={closeAlbum}
          onBackToAlbum={() => setCurrentKey(null)}
          spaName={spaName}
          slug={slug}
        />
      ) : null}
    </>
  );
}
