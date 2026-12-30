"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import type { Review, ReviewAspectId, ReviewListResponse, ReviewPhoto, ReviewSummary } from "@vedic/shared";
import {
  DISTRIBUTION_LABELS,
  MAX_REVIEW_PHOTO_BYTES,
  MAX_REVIEW_PHOTOS,
  REVIEW_ASPECTS,
  REVIEW_BODY_MAX,
  REVIEW_BODY_MIN,
  REVIEW_TITLE_MAX,
  REVIEW_TITLE_MIN,
  emptyAspectScores,
} from "@vedic/shared";
import { shortDate } from "@/lib/format";
import { RatingControl, RatingDisplay, RatingStars } from "@/components/RatingStars";
import { UserAvatar } from "@/components/UserAvatar";
import { ReviewAuthLightbox } from "@/components/spa/ReviewAuthLightbox";
import { easeScrollTo } from "@/lib/smoothScroll";
import { clearToast, toast } from "@/stores/toastStore";
import { useReviewFormStore } from "@/stores/reviewFormStore";
import { RemotePhoto } from "@/components/RemotePhoto";
import { PHOTO_ACCEPT, PHOTO_TYPES_HINT } from "@/lib/photoAccept";
import { fileWithCanonicalName, validatePickedPhoto } from "@/lib/photoValidate";
import { ReviewPhotos } from "@/components/spa/ReviewPhotos";
import { useApi } from "@/lib/useApi";
import { useListingPhotoModeration } from "@/stores/listingPhotoModerationStore";
import { clearPendingReview, loadPendingReview, savePendingReview } from "@/lib/pendingReview";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";

async function bustPublicReviewCache(slug: string) {
  await fetch("/api/revalidate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug }),
  }).catch(() => undefined);
}

function pendingReviewKey(slug: string) {
  return `vedic-pending-review:${slug}`;
}

function monthLabel(yyyyMm: string | null): string | null {
  if (!yyyyMm) return null;
  const [y, m] = yyyyMm.split("-");
  const date = new Date(Number(y), Number(m) - 1, 1);
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function Distribution({ summary }: { summary: ReviewSummary }) {
  const max = Math.max(1, ...Object.values(summary.distribution));
  return (
    <div className="space-y-1.5">
      {([5, 4, 3, 2, 1] as const).map((bucket) => {
        const n = summary.distribution[bucket];
        const pct = summary.ratingCount ? Math.round((100 * n) / summary.ratingCount) : 0;
        return (
          <div key={bucket} className="grid grid-cols-[7rem_1fr_2.5rem] items-center gap-2 text-sm">
            <span className="flex items-center gap-1 text-foreground/70">
              <RatingDisplay rating={bucket} showValue={false} />
              <span className="sr-only">{DISTRIBUTION_LABELS[bucket]}</span>
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-veda-100">
              <div
                className="h-full rounded-full bg-turmeric-500"
                style={{ width: `${Math.round((100 * n) / max)}%` }}
              />
            </div>
            <span className="text-right tabular-nums text-foreground/60">{pct}%</span>
          </div>
        );
      })}
    </div>
  );
}

function visitParts(visitedOn: string | null): { month: string; year: string } {
  if (!visitedOn) return { month: "", year: "" };
  const [year, month] = visitedOn.split("-");
  return { month: String(Number(month)), year };
}

type ReviewDraftSeed = { payload: Record<string, unknown>; files: File[] };

function draftVisit(payload: Record<string, unknown>): { month: string; year: string } {
  const month = payload.visitedMonth != null ? String(payload.visitedMonth) : "";
  const year = payload.visitedYear != null ? String(payload.visitedYear) : "";
  return { month, year };
}

function ReviewForm({
  slug,
  onCreated,
  onCancel,
  initial,
  seed,
}: {
  slug: string;
  onCreated: (review: Review) => void;
  onCancel: () => void;
  initial?: Review;
  seed?: ReviewDraftSeed | null;
}) {
  const { data: session, update } = useSession();
  const overallId = useId();
  const photosId = useId();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const pendingBody = useRef<FormData | null>(null);
  const pendingPayload = useRef<unknown>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const editing = Boolean(initial);
  const seedPayload = seed?.payload ?? null;
  const seedAspects = (seedPayload?.aspects as Record<ReviewAspectId, number | null> | undefined) ?? null;
  const [rating, setRating] = useState<number | null>(
    initial?.rating ?? (typeof seedPayload?.rating === "number" ? seedPayload.rating : null)
  );
  const [aspects, setAspects] = useState(initial?.aspects ?? seedAspects ?? emptyAspectScores());
  const [na, setNa] = useState<Record<ReviewAspectId, boolean>>(
    () =>
      Object.fromEntries(
        REVIEW_ASPECTS.map((a) => [
          a.id,
          initial ? initial.aspects[a.id] == null : seedAspects ? seedAspects[a.id] == null : false,
        ])
      ) as Record<ReviewAspectId, boolean>
  );
  const [title, setTitle] = useState(initial?.title ?? (typeof seedPayload?.title === "string" ? seedPayload.title : ""));
  const [body, setBody] = useState(initial?.body ?? (typeof seedPayload?.body === "string" ? seedPayload.body : ""));
  const [recommends, setRecommends] = useState<boolean | null>(
    initial?.recommends ?? (typeof seedPayload?.recommends === "boolean" ? seedPayload.recommends : null)
  );
  const initialVisit = seedPayload ? draftVisit(seedPayload) : visitParts(initial?.visitedOn ?? null);
  const [visitedMonth, setVisitedMonth] = useState(initialVisit.month);
  const [visitedYear, setVisitedYear] = useState(initialVisit.year);
  const [genuine, setGenuine] = useState(editing || Boolean(seed));
  const [keepPhotos, setKeepPhotos] = useState<ReviewPhoto[]>(initial?.photos ?? []);
  const [photos, setPhotos] = useState<File[]>(seed?.files ?? []);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const yearNow = new Date().getFullYear();
  const years = useMemo(() => Array.from({ length: 16 }, (_, i) => yearNow - i), [yearNow]);

  function setAspect(id: ReviewAspectId, value: number | null) {
    setNa((prev) => ({ ...prev, [id]: false }));
    setAspects((prev) => ({ ...prev, [id]: value }));
  }

  function toggleNa(id: ReviewAspectId) {
    setNa((prev) => {
      const next = !prev[id];
      if (next) setAspects((a) => ({ ...a, [id]: null }));
      return { ...prev, [id]: next };
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (rating == null) {
      setError("Please rate your overall experience.");
      return;
    }
    if (recommends == null) {
      setError("Please say whether you would recommend this clinic.");
      return;
    }
    if (!editing && !genuine) {
      setError("Please confirm this is a genuine personal experience.");
      return;
    }
    if (keepPhotos.length + photos.length > MAX_REVIEW_PHOTOS) {
      setError(`You can attach at most ${MAX_REVIEW_PHOTOS} photographs.`);
      return;
    }
    for (const file of photos) {
      const photoError = await validatePickedPhoto(file);
      if (photoError) {
        setError(photoError);
        return;
      }
    }
    const payload = {
      rating,
      title,
      body,
      recommends,
      confirmedGenuine: true,
      visitedMonth: visitedMonth ? Number(visitedMonth) : undefined,
      visitedYear: visitedYear ? Number(visitedYear) : undefined,
      aspects: Object.fromEntries(
        REVIEW_ASPECTS.map((a) => [a.id, na[a.id] ? null : aspects[a.id]])
      ),
      ...(editing ? { keepPhotoIds: keepPhotos.map((p) => p.id) } : {}),
    };
    const fd = new FormData();
    fd.append("payload", JSON.stringify(payload));
    for (const file of photos) fd.append("photos", file);

    const token = session?.apiToken;
    if (!token) {
      pendingBody.current = fd;
      pendingPayload.current = payload;
      setAuthOpen(true);
      return;
    }
    try {
      await postReview(token, fd);
    } catch {
      /* error already shown on the form */
    }
  }

  async function postReview(token: string, fd: FormData) {
    setSubmitting(true);
    try {
      const path = editing ? `/reviews/${initial!.id}` : `/spas/${slug}/reviews`;
      const res = await fetch(`${API_URL}${path}`, {
        method: editing ? "PATCH" : "POST",
        headers: { authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? (editing ? "Could not update review" : "Could not submit review"));
      sessionStorage.removeItem(pendingReviewKey(slug));
      await clearPendingReview(slug).catch(() => undefined);
      pendingBody.current = null;
      toast(editing ? "Review updated." : "Review posted.");
      onCreated(data as Review);
    } catch (err) {
      const message = err instanceof Error ? err.message : editing ? "Could not update review" : "Could not submit review";
      setError(message);
      toast(message, "error");
      throw err;
    } finally {
      setSubmitting(false);
    }
  }

  async function postAfterAuth() {
    let sess = await update();
    if (!sess?.apiToken) {
      await new Promise((r) => setTimeout(r, 300));
      sess = await update();
    }
    const token = sess?.apiToken;
    if (!token) throw new Error("Signed in, but the session is not ready. Please try posting again.");
    const fd = pendingBody.current;
    if (!fd) throw new Error("Review draft was lost. Please try posting again.");
    setAuthOpen(false);
    try {
      await postReview(token, fd);
    } catch {
      /* error already shown on the form */
    }
  }

  return (
    <>
    <form onSubmit={submit} className="mt-4 space-y-4 rounded-2xl border border-veda-200 bg-white p-4">
      <div>
        <p id={overallId} className="text-sm font-medium">
          Overall experience <span className="text-red-600">*</span>
        </p>
        <RatingControl value={rating} onChange={setRating} labelledBy={overallId} />
      </div>

      <label className="block text-sm font-medium">
        Review title <span className="text-red-600">*</span>
        <input
          required
          minLength={REVIEW_TITLE_MIN}
          maxLength={REVIEW_TITLE_MAX}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Sum up your stay"
          className="mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm font-normal"
        />
        <span className="text-xs text-foreground/50">
          {title.length}/{REVIEW_TITLE_MAX}
        </span>
      </label>

      <label className="block text-sm font-medium">
        Review description <span className="text-red-600">*</span>
        <textarea
          required
          minLength={REVIEW_BODY_MIN}
          maxLength={REVIEW_BODY_MAX}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Tell other travelers about your experience"
          rows={5}
          className="mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm font-normal"
        />
        <span className="text-xs text-foreground/50">
          {body.length}/{REVIEW_BODY_MAX} (min {REVIEW_BODY_MIN})
        </span>
      </label>

      <fieldset>
        <legend className="text-sm font-medium">
          Would you recommend this clinic? <span className="text-red-600">*</span>
        </legend>
        <div className="mt-2 flex gap-3">
          {[true, false].map((v) => (
            <label key={String(v)} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="recommends"
                checked={recommends === v}
                onChange={() => setRecommends(v)}
              />
              {v ? "Yes" : "No"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-medium">
          Visit month
          <select
            value={visitedMonth}
            onChange={(e) => setVisitedMonth(e.target.value)}
            className="mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm font-normal"
          >
            <option value="">Optional</option>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {new Date(2000, i, 1).toLocaleString(undefined, { month: "long" })}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium">
          Visit year
          <select
            value={visitedYear}
            onChange={(e) => setVisitedYear(e.target.value)}
            className="mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm font-normal"
          >
            <option value="">Optional</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="space-y-4 border-t border-veda-100 pt-4">
        <p className="text-sm font-medium">Detailed ratings</p>
        <p className="text-xs text-foreground/60">
          Mark Not applicable if you did not experience that part of the stay. It is stored as blank,
          never as zero.
        </p>
        {REVIEW_ASPECTS.map((aspect) => {
          const labelId = `${overallId}-${aspect.id}`;
          return (
            <div key={aspect.id} className="rounded-xl bg-veda-50/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p id={labelId} className="text-sm font-medium">
                  {aspect.label}
                </p>
                <label className="flex items-center gap-2 text-xs text-foreground/70">
                  <input
                    type="checkbox"
                    checked={na[aspect.id]}
                    onChange={() => toggleNa(aspect.id)}
                  />
                  Not applicable
                </label>
              </div>
              {na[aspect.id] ? (
                <p className="mt-1 text-xs text-foreground/50">Won&apos;t count toward this category average.</p>
              ) : (
                <RatingControl
                  value={aspects[aspect.id]}
                  onChange={(v) => setAspect(aspect.id, v)}
                  labelledBy={labelId}
                  allowEmpty
                />
              )}
            </div>
          );
        })}
      </div>

      <div>
        <label htmlFor={photosId} className="block text-sm font-medium">
          Photographs (optional, max {MAX_REVIEW_PHOTOS})
        </label>
        <p className="mt-2 text-xs leading-6 text-foreground/70">
          Upload only photos from your own clinic experience that you have the right to share. Do not
          include identifiable patients, private medical information, copyrighted images or
          inappropriate content.
        </p>
        <input
          id={photosId}
          ref={photoInputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          multiple
          className="sr-only"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (picked.length === 0) return;
            void (async () => {
              setError(null);
              clearToast();
              const accepted: File[] = [];
              let lastErr: string | null = null;
              for (const file of picked) {
                const photoError = await validatePickedPhoto(file);
                if (photoError) {
                  lastErr = photoError;
                  continue;
                }
                accepted.push(
                  await fileWithCanonicalName(file, file.name, file.type, file.lastModified)
                );
              }
              if (lastErr) {
                setError(lastErr);
                toast(lastErr, "error");
              }
              if (accepted.length > 0) {
                setPhotos((prev) =>
                  [...prev, ...accepted].slice(0, Math.max(0, MAX_REVIEW_PHOTOS - keepPhotos.length))
                );
              }
            })();
          }}
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <button
            type="button"
            onClick={() => {
              setError(null);
              clearToast();
              photoInputRef.current?.click();
            }}
            className="rounded-full border border-veda-300 bg-white px-3 py-1.5 font-medium text-veda-900 hover:bg-veda-50"
          >
            Choose files
          </button>
          {keepPhotos.length + photos.length === 0 ? (
            <span className="text-foreground/60">No file chosen</span>
          ) : null}
          <span className="text-foreground/50">{PHOTO_TYPES_HINT}</span>
        </div>
      </div>
      {keepPhotos.length + photos.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {keepPhotos.map((photo) => (
            <li key={`keep-${photo.id}`} className="relative">
              <RemotePhoto
                src={photo.url}
                alt=""
                className="h-16 w-16 rounded-lg object-cover"
              />
              <button
                type="button"
                className="absolute -right-1 -top-1 rounded-full bg-white px-1 text-xs shadow"
                onClick={() => setKeepPhotos((prev) => prev.filter((p) => p.id !== photo.id))}
              >
                ×
              </button>
            </li>
          ))}
          {photos.map((file, i) => (
            <li key={`${file.name}-${i}`} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={URL.createObjectURL(file)}
                alt=""
                className="h-16 w-16 rounded-lg object-cover"
              />
              <button
                type="button"
                className="absolute -right-1 -top-1 rounded-full bg-white px-1 text-xs shadow"
                onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {editing ? null : (
      <label className="flex items-center gap-2 pt-3 text-sm">
        <input
          type="checkbox"
          className="size-4 shrink-0"
          checked={genuine}
          onChange={(e) => setGenuine(e.target.checked)}
        />
        <span>
          I confirm this review is a genuine personal experience. <span className="text-red-600">*</span>
        </span>
      </label>
      )}

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-full bg-veda-700 px-5 py-2 text-sm font-medium text-white hover:bg-veda-600 disabled:opacity-50"
        >
          {submitting ? (editing ? "Saving…" : "Posting…") : editing ? "Save review" : "Post review"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full border border-veda-300 px-5 py-2 text-sm hover:bg-veda-50"
        >
          Cancel
        </button>
      </div>
    </form>
    <ReviewAuthLightbox
      open={authOpen}
      onClose={() => setAuthOpen(false)}
      onAuthenticated={postAfterAuth}
      onBeforeGoogle={async () => {
        const payload = pendingPayload.current;
        await savePendingReview(slug, payload, photos);
        sessionStorage.setItem(pendingReviewKey(slug), JSON.stringify({ payload }));
      }}
    />
    </>
  );
}

function responseWasEdited(response: Review["response"]): boolean {
  if (!response?.updatedAt) return false;
  return new Date(response.updatedAt).getTime() - new Date(response.createdAt).getTime() > 2000;
}

function ReviewCard({
  review,
  slug,
  canRespond,
  canEdit,
  onChanged,
}: {
  review: Review;
  slug: string;
  canRespond: boolean;
  canEdit: boolean;
  onChanged: (next: Review) => void;
}) {
  const { call } = useApi();
  const visit = monthLabel(review.visitedOn);
  const [editing, setEditing] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [busy, setBusy] = useState(false);
  const editingResponse = Boolean(review.response);

  async function postReply() {
    setBusy(true);
    try {
      const updated = await call<Review>(`/reviews/${review.id}/response`, {
        method: "POST",
        body: { body: replyText.trim() },
      });
      setReplyOpen(false);
      setReplyText("");
      onChanged(updated);
      toast(editingResponse ? "Response updated." : "Response posted.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not post response", "error");
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <article className="rounded-2xl border border-veda-100 bg-white p-4">
        <ReviewForm
          slug={slug}
          initial={review}
          onCancel={() => setEditing(false)}
          onCreated={(next) => {
            setEditing(false);
            onChanged(next);
          }}
        />
        {review.response ? (
          <div className="mt-3 rounded-xl bg-turmeric-50 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-turmeric-800">
              Response from {review.response.responderName}
            </p>
            <p className="mt-1 text-sm text-foreground/80">{review.response.body}</p>
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <article className="rounded-2xl border border-veda-100 bg-white p-4">
      <div className="flex items-center gap-3">
        <UserAvatar name={review.user.name} src={review.user.avatarUrl} size={36} />
        <div className="min-w-0 flex-1">
          <Link
            href={`/profile/${review.user.username}`}
            className="text-sm font-medium text-veda-900 hover:underline"
          >
            {review.user.name}
          </Link>
          <p className="text-xs text-foreground/50">
            {shortDate(review.createdAt)}
            {review.editedAt ? ` · Edited on ${shortDate(review.editedAt)}` : ""}
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="shrink-0 rounded-full border border-veda-300 px-3 py-1 text-xs hover:bg-veda-50"
          >
            Edit
          </button>
        ) : null}
      </div>
      <div className="mt-2">
        <RatingStars rating={review.rating} />
      </div>
      <h3 className="mt-1 font-medium text-veda-900">{review.title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-foreground/80">{review.body}</p>
      <p className="mt-2 text-sm text-foreground/70">
        {review.recommends == null
          ? null
          : review.recommends
            ? "Recommends this clinic"
            : "Does not recommend this clinic"}
        {visit ? ` · Visited ${visit}` : ""}
      </p>
      <dl className="mt-3 grid gap-1 text-xs sm:grid-cols-2">
        {REVIEW_ASPECTS.map((aspect) => {
          const score = review.aspects[aspect.id];
          return (
            <div key={aspect.id} className="flex items-center justify-between gap-2">
              <dt className="text-foreground/60">{aspect.label}</dt>
              <dd>
                {score == null ? (
                  <span className="text-foreground/40">N/A</span>
                ) : (
                  <RatingDisplay rating={score} size="sm" />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {review.photos.length > 0 ? (
        <ReviewPhotos slug={slug} photos={review.photos} authorName={review.user.name} />
      ) : null}
      {review.response && !replyOpen ? (
        <div className="mt-3 rounded-xl bg-turmeric-50 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-turmeric-800">
            Response from {review.response.responderName}
          </p>
          <p className="mt-1 text-sm text-foreground/80">{review.response.body}</p>
          {responseWasEdited(review.response) ? (
            <p className="mt-1 text-xs text-foreground/50">
              Edited on {shortDate(review.response.updatedAt!)}
            </p>
          ) : null}
          {canRespond ? (
            <button
              type="button"
              onClick={() => {
                setReplyText(review.response?.body ?? "");
                setReplyOpen(true);
              }}
              className="mt-2 rounded-full border border-veda-300 px-3 py-1 text-xs hover:bg-veda-50"
            >
              Edit response
            </button>
          ) : null}
        </div>
      ) : canRespond && replyOpen ? (
        <div className="mt-3 space-y-2">
          <textarea
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            rows={3}
            placeholder="Thank the guest, address concerns…"
            className="w-full rounded-lg border border-veda-200 px-3 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void postReply()}
              disabled={busy || replyText.trim().length < 3}
              className="rounded-full bg-veda-700 px-4 py-1.5 text-sm text-white hover:bg-veda-600 disabled:opacity-50"
            >
              {editingResponse ? "Save response" : "Post response"}
            </button>
            <button
              type="button"
              onClick={() => {
                setReplyOpen(false);
                setReplyText("");
              }}
              className="rounded-full px-3 py-1.5 text-sm text-foreground/60 hover:bg-veda-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : canRespond ? (
        <button
          type="button"
          onClick={() => setReplyOpen(true)}
          className="mt-3 rounded-full border border-veda-300 px-4 py-1.5 text-sm hover:bg-veda-50"
        >
          Respond
        </button>
      ) : null}
    </article>
  );
}

const EMPTY_SUMMARY: ReviewSummary = {
  ratingAvg: 0,
  ratingCount: 0,
  recommendPercent: null,
  distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  aspectAvgs: emptyAspectScores(),
};

export function ReviewsSection({ slug, initial }: { slug: string; initial: ReviewListResponse }) {
  const { data: session } = useSession();
  const router = useRouter();
  const formRef = useRef<HTMLDivElement>(null);
  const resumeLock = useRef(false);
  const listFetchGen = useRef(0);
  const [reviews, setReviews] = useState(initial.items);
  const [total, setTotal] = useState(initial.total);
  const [summary, setSummary] = useState(initial.summary ?? EMPTY_SUMMARY);
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [draftSeed, setDraftSeed] = useState<ReviewDraftSeed | null>(null);
  const [canRespondFromApi, setCanRespondFromApi] = useState(false);
  const openNonce = useReviewFormStore((s) => s.openNonce);
  const gallerySlug = useListingPhotoModeration((s) => s.slug);
  const galleryCanRespond = useListingPhotoModeration((s) => s.canFlag || s.canModerate);
  const canRespond =
    canRespondFromApi || (gallerySlug === slug && galleryCanRespond);

  async function syncFromServer(optimistic?: Review) {
    listFetchGen.current += 1;
    const gen = listFetchGen.current;
    if (optimistic) {
      setReviews((prev) => {
        if (prev.some((r) => r.id === optimistic.id)) {
          return prev.map((r) => (r.id === optimistic.id ? optimistic : r));
        }
        return [optimistic, ...prev];
      });
    }
    try {
      const res = await fetch(`${API_URL}/spas/${slug}/reviews?page=1`);
      const data: ReviewListResponse = await res.json();
      if (gen === listFetchGen.current && Array.isArray(data?.items)) {
        setReviews(data.items);
        setTotal(data.total);
        if (data.summary) setSummary(data.summary);
      }
    } catch {
      /* keep optimistic list */
    }
    await bustPublicReviewCache(slug);
    router.refresh();
  }

  useEffect(() => {
    let cancelled = false;
    const gen = listFetchGen.current;
    const headers: HeadersInit = {};
    if (session?.apiToken) headers.authorization = `Bearer ${session.apiToken}`;
    fetch(`${API_URL}/spas/${slug}/reviews?page=1`, { headers })
      .then((res) => res.json())
      .then((data: ReviewListResponse) => {
        if (cancelled) return;
        setCanRespondFromApi(Boolean(data.canRespond));
        if (gen !== listFetchGen.current || !Array.isArray(data?.items)) return;
        setReviews(data.items);
        setTotal(data.total);
        if (data.summary) setSummary(data.summary);
      })
      .catch(() => {
        if (!cancelled) setCanRespondFromApi(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.apiToken, slug]);

  useEffect(() => {
    if (openNonce === 0) return;
    setShowForm(true);
  }, [openNonce]);

  useEffect(() => {
    if (!showForm) return;
    const el = formRef.current;
    if (!el) return;
    const id = window.setTimeout(() => easeScrollTo(el), 80);
    return () => window.clearTimeout(id);
  }, [showForm, openNonce]);

  useEffect(() => {
    if (!session?.apiToken || resumeLock.current) return;
    resumeLock.current = true;
    void (async () => {
      const draft = await loadPendingReview(slug).catch(() => null);
      const raw = sessionStorage.getItem(pendingReviewKey(slug));
      let stored: { payload?: unknown; attempted?: boolean } = {};
      if (raw) {
        try {
          stored = JSON.parse(raw) as { payload?: unknown; attempted?: boolean };
        } catch {
          stored = {};
        }
      }
      const payload = draft?.payload ?? stored.payload;
      if (!payload || typeof payload !== "object") {
        resumeLock.current = false;
        return;
      }
      const seed: ReviewDraftSeed = {
        payload: payload as Record<string, unknown>,
        files: draft?.files ?? [],
      };

      function restoreDraft() {
        setDraftSeed(seed);
        setShowForm(true);
      }

      if (stored.attempted) {
        restoreDraft();
        return;
      }

      try {
        const fd = new FormData();
        fd.append("payload", JSON.stringify(payload));
        for (const file of seed.files) fd.append("photos", file);
        const res = await fetch(`${API_URL}/spas/${slug}/reviews`, {
          method: "POST",
          headers: { authorization: `Bearer ${session.apiToken}` },
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not submit review");
        sessionStorage.removeItem(pendingReviewKey(slug));
        await clearPendingReview(slug).catch(() => undefined);
        setShowForm(false);
        setDraftSeed(null);
        toast("Review posted.");
        await syncFromServer(data as Review);
      } catch (err) {
        sessionStorage.setItem(
          pendingReviewKey(slug),
          JSON.stringify({ payload, attempted: true })
        );
        restoreDraft();
        const message = err instanceof Error ? err.message : "Could not submit review";
        toast(message, "error");
      }
    })();
  }, [session?.apiToken, slug]);

  async function loadMore() {
    const next = page + 1;
    const res = await fetch(`${API_URL}/spas/${slug}/reviews?page=${next}`);
    const data: ReviewListResponse = await res.json();
    setReviews((prev) => [...prev, ...data.items]);
    setSummary(data.summary);
    setPage(next);
  }

  return (
    <section id="listing-reviews" className="mt-10 scroll-mt-16">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-veda-900">Reviews ({summary.ratingCount})</h2>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-veda-300 px-4 py-1.5 text-sm font-bold text-veda-800 hover:bg-veda-50"
        >
          {showForm ? (
            "Cancel"
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
              </svg>
              Write a review
            </>
          )}
        </button>
      </div>

      {summary.ratingCount > 0 ? (
        <div className="mt-4 grid gap-6 rounded-2xl border border-veda-100 bg-white p-4 lg:grid-cols-[16rem_1fr]">
          <div>
            <p className="text-4xl font-bold tabular-nums text-veda-900">{summary.ratingAvg.toFixed(1)}</p>
            <RatingDisplay rating={summary.ratingAvg} count={summary.ratingCount} size="lg" />
            <p className="mt-2 text-sm text-foreground/70">
              {summary.recommendPercent == null
                ? "No recommendation data yet"
                : `${summary.recommendPercent}% of reviewers recommend this clinic`}
            </p>
          </div>
          <Distribution summary={summary} />
          <dl className="grid gap-2 text-sm lg:col-span-2 sm:grid-cols-2">
            {REVIEW_ASPECTS.map((aspect) => (
              <div key={aspect.id} className="flex items-center justify-between gap-3">
                <dt className="text-foreground/70">{aspect.label}</dt>
                <dd>
                  {summary.aspectAvgs[aspect.id] == null ? (
                    <span className="text-foreground/40">N/A</span>
                  ) : (
                    <RatingDisplay rating={summary.aspectAvgs[aspect.id]!} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <p className="mt-3 text-sm text-foreground/60">No reviews yet. Be the first to share your stay.</p>
      )}

      {showForm ? (
        <div ref={formRef} className="scroll-mt-24">
          <ReviewForm
            key={draftSeed ? "pending-draft" : "new-review"}
            slug={slug}
            seed={draftSeed}
            onCancel={() => {
              setShowForm(false);
              setDraftSeed(null);
              sessionStorage.removeItem(pendingReviewKey(slug));
              void clearPendingReview(slug);
            }}
            onCreated={async (review) => {
              setShowForm(false);
              setDraftSeed(null);
              await syncFromServer(review);
            }}
          />
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        {reviews.map((review) => (
          <ReviewCard
            key={review.id}
            review={review}
            slug={slug}
            canRespond={canRespond}
            canEdit={Number(session?.appUser?.id) === Number(review.user.id)}
            onChanged={(next) => {
              void syncFromServer(next);
            }}
          />
        ))}
      </div>

      {reviews.length < total ? (
        <button
          onClick={loadMore}
          className="mt-4 w-full rounded-full border border-veda-300 py-2 text-sm text-veda-800 hover:bg-veda-50"
        >
          Show more reviews
        </button>
      ) : null}
    </section>
  );
}
