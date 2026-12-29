"use client";

import { useReviewFormStore } from "@/stores/reviewFormStore";

export function WriteReviewLink() {
  const requestOpen = useReviewFormStore((s) => s.requestOpen);

  return (
    <button
      type="button"
      onClick={() => requestOpen()}
      className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-medium text-veda-800 hover:text-veda-950 hover:underline"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden
      >
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
      </svg>
      Write a review
    </button>
  );
}
