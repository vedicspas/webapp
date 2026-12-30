"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useWishlistStore } from "@/stores/wishlistStore";
import { ReviewAuthLightbox } from "@/components/spa/ReviewAuthLightbox";
import {
  clearPendingWishlist,
  loadPendingWishlist,
  savePendingWishlist,
} from "@/lib/listingAuth";

export function WishlistButton({ spaId, className = "" }: { spaId: number; className?: string }) {
  const { data: session, update } = useSession();
  const saved = useWishlistStore((s) => s.ids.has(spaId));
  const toggle = useWishlistStore((s) => s.toggle);
  const [authOpen, setAuthOpen] = useState(false);
  const resumedRef = useRef(false);
  const tokenRef = useRef<string | undefined>(session?.apiToken);
  tokenRef.current = session?.apiToken;

  const waitForToken = useCallback(
    async (preferred?: string | null) => {
      if (preferred) return preferred;
      if (tokenRef.current) return tokenRef.current;
      let sess = await update();
      if (sess?.apiToken) return sess.apiToken;
      await new Promise((r) => setTimeout(r, 300));
      sess = await update();
      return sess?.apiToken || tokenRef.current || "";
    },
    [update]
  );

  const saveHeart = useCallback(
    (token: string) => {
      toggle(spaId, token);
      clearPendingWishlist();
    },
    [spaId, toggle]
  );

  useEffect(() => {
    if (!session?.apiToken || resumedRef.current) return;
    const pending = loadPendingWishlist();
    if (pending !== spaId) return;
    resumedRef.current = true;
    clearPendingWishlist();
    saveHeart(session.apiToken);
  }, [session?.apiToken, spaId, saveHeart]);

  return (
    <>
      <button
        aria-label={saved ? "Remove from wishlist" : "Save to wishlist"}
        className={`grid h-9 w-9 place-items-center rounded-full bg-white/90 text-lg shadow transition hover:scale-110 ${className}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!session?.apiToken) {
            savePendingWishlist(spaId);
            setAuthOpen(true);
            return;
          }
          toggle(spaId, session.apiToken);
        }}
      >
        <span className={saved ? "text-red-500" : "text-veda-800"}>{saved ? "\u2665" : "\u2661"}</span>
      </button>
      <ReviewAuthLightbox
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onBeforeGoogle={() => savePendingWishlist(spaId)}
        onAuthenticated={async (sess) => {
          setAuthOpen(false);
          const token = await waitForToken(sess?.apiToken);
          if (!token) return;
          resumedRef.current = true;
          saveHeart(token);
        }}
        title="Please login / sign up to save this clinic"
        description="Stay on this page. After you continue, the clinic will be added to your wishlist."
        loginSubmitLabel="Sign in and save"
        signupSubmitLabel="Create account and save"
      />
    </>
  );
}
