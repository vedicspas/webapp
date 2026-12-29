"use client";

import { create } from "zustand";

interface ReviewFormState {
  openNonce: number;
  requestOpen: () => void;
}

export const useReviewFormStore = create<ReviewFormState>((set) => ({
  openNonce: 0,
  requestOpen: () => set((s) => ({ openNonce: s.openNonce + 1 })),
}));
