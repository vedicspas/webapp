"use client";

/** Paths that bounce guests to /auth/signin — leave these after sign-out. */
export function isAuthGatedPath(path: string): boolean {
  const p = path.split("?")[0] || "/";
  return (
    p.startsWith("/account") ||
    p.startsWith("/vendor") ||
    p.startsWith("/admin") ||
    p.startsWith("/auth") ||
    p === "/wishlist" ||
    p.startsWith("/wishlist/") ||
    /^\/profile\/[^/]+\/edit$/.test(p)
  );
}

export function currentPathAndQuery(): string {
  if (typeof window === "undefined") return "/";
  return `${window.location.pathname}${window.location.search}`;
}

export function signOutReturnPath(): string {
  const here = currentPathAndQuery();
  return isAuthGatedPath(here) ? "/" : here || "/";
}

export function signInWithReturnHref(returnTo: string): string {
  const path = returnTo.split("?")[0] || "/";
  if (path.startsWith("/auth")) return "/auth/signin";
  return `/auth/signin?callbackUrl=${encodeURIComponent(returnTo || "/")}`;
}

export function qaPendingKey(slug: string) {
  return `vedic-pending-qa:${slug}`;
}

export type PendingQa =
  | { kind: "ask"; body: string }
  | { kind: "answer"; body: string; questionId: number; parentAnswerId?: number | null };

export function savePendingQa(slug: string, pending: PendingQa) {
  sessionStorage.setItem(qaPendingKey(slug), JSON.stringify(pending));
}

export function loadPendingQa(slug: string): PendingQa | null {
  try {
    const raw = sessionStorage.getItem(qaPendingKey(slug));
    if (!raw) return null;
    const data = JSON.parse(raw) as PendingQa;
    if (data.kind === "ask" && typeof data.body === "string") return data;
    if (
      data.kind === "answer" &&
      typeof data.body === "string" &&
      typeof data.questionId === "number"
    ) {
      return {
        kind: "answer",
        body: data.body,
        questionId: data.questionId,
        parentAnswerId:
          typeof data.parentAnswerId === "number" ? data.parentAnswerId : null,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function clearPendingQa(slug: string) {
  sessionStorage.removeItem(qaPendingKey(slug));
}

export function bookingPendingKey(slug: string) {
  return `vedic-pending-book:${slug}`;
}

export type PendingBooking = {
  treatmentId: number | null;
  date: string;
  selectedStart: string | null;
  selectedBatchId: number | null;
  partySize: number;
  submit: boolean;
};

export function savePendingBooking(slug: string, draft: PendingBooking) {
  sessionStorage.setItem(bookingPendingKey(slug), JSON.stringify(draft));
}

export function loadPendingBooking(slug: string): PendingBooking | null {
  try {
    const raw = sessionStorage.getItem(bookingPendingKey(slug));
    if (!raw) return null;
    const data = JSON.parse(raw) as PendingBooking;
    if (typeof data !== "object" || data === null) return null;
    return {
      treatmentId: typeof data.treatmentId === "number" ? data.treatmentId : null,
      date: typeof data.date === "string" ? data.date : "",
      selectedStart: typeof data.selectedStart === "string" ? data.selectedStart : null,
      selectedBatchId: typeof data.selectedBatchId === "number" ? data.selectedBatchId : null,
      partySize: typeof data.partySize === "number" ? data.partySize : 1,
      submit: Boolean(data.submit),
    };
  } catch {
    return null;
  }
}

export function clearPendingBooking(slug: string) {
  sessionStorage.removeItem(bookingPendingKey(slug));
}

export function wishlistPendingKey() {
  return "vedic-pending-wishlist";
}

export function savePendingWishlist(spaId: number) {
  sessionStorage.setItem(wishlistPendingKey(), String(spaId));
}

export function loadPendingWishlist(): number | null {
  const raw = sessionStorage.getItem(wishlistPendingKey());
  const id = raw ? Number(raw) : NaN;
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function clearPendingWishlist() {
  sessionStorage.removeItem(wishlistPendingKey());
}
