"use client";

import { easeScrollTo } from "@/lib/smoothScroll";

export function ListingReviewsLink({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <a
      href="#listing-reviews"
      onClick={(e) => {
        e.preventDefault();
        const el = document.getElementById("listing-reviews");
        if (el) easeScrollTo(el);
      }}
      className="text-foreground/60 underline underline-offset-2 hover:text-veda-800"
    >
      ({count} {count === 1 ? "review" : "reviews"})
    </a>
  );
}
