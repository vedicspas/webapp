"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { signOutAndStay } from "@/lib/signOut";
import { UserMenu } from "@/components/UserMenu";
import { useListingNavStore } from "@/stores/listingNavStore";
import { signInWithReturnHref } from "@/lib/listingAuth";

const NAV = [
  { href: "/spas", label: "Find a clinic" },
  { href: "/wishlist", label: "Wishlist" },
  { href: "/account/bookings", label: "My bookings" },
];

export function Header() {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [signInHref, setSignInHref] = useState("/auth/signin");
  const listingNav = useListingNavStore((s) => s.active);
  const user = session?.appUser;
  const sessionReady = status !== "loading";
  const listClinicHref = user?.role === "admin" ? "/admin/spas/new" : "/list-spa";

  useEffect(() => {
    if (listingNav) setOpen(false);
  }, [listingNav]);

  useEffect(() => {
    setSignInHref(signInWithReturnHref(`${window.location.pathname}${window.location.search}`));
  }, [pathname]);

  return (
    <header
      className={`sticky top-0 z-40 bg-veda-800 text-white shadow-md ${
        listingNav ? "invisible pointer-events-none" : ""
      }`}
      aria-hidden={listingNav}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" className="flex shrink-0 items-center" aria-label="AyurvedaAdvisor home">
          <img src="/logo-ayurvedaadvisor.svg" alt="AyurvedaAdvisor" className="h-8 w-auto sm:h-12" />
        </Link>

        <nav className="hidden items-center gap-5 text-sm md:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="hover:text-turmeric-200">
              {item.label}
            </Link>
          ))}
          <Link href={listClinicHref} className="hover:text-turmeric-200">
            List a clinic
          </Link>
          {user?.role === "vendor" || user?.role === "admin" ? (
            <Link href="/vendor" className="hover:text-turmeric-200">
              Vendor dashboard
            </Link>
          ) : null}
          {!sessionReady ? (
            <span className="inline-block h-8 w-24 animate-pulse rounded-full bg-white/20" />
          ) : user ? (
            <UserMenu user={user} />
          ) : (
            <Link
              href={signInHref}
              className="rounded-full bg-turmeric-400 px-4 py-1.5 font-medium text-veda-900 hover:bg-turmeric-300"
            >
              Sign in
            </Link>
          )}
        </nav>

        <button
          className="md:hidden"
          aria-label="Toggle menu"
          onClick={() => setOpen((v) => !v)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>

      {open ? (
        <nav className="flex flex-col gap-1 border-t border-white/10 px-4 pb-4 pt-2 text-sm md:hidden">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
              {item.label}
            </Link>
          ))}
          <Link href={listClinicHref} className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
            List a clinic
          </Link>
          {user?.role === "vendor" || user?.role === "admin" ? (
            <Link href="/vendor" className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
              Vendor dashboard
            </Link>
          ) : null}
          {!sessionReady ? (
            <span className="rounded px-2 py-2 text-white/60">Loading…</span>
          ) : user ? (
            <>
              {user.role === "admin" ? (
                <Link href="/admin" className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
                  Admin Dashboard
                </Link>
              ) : (
                <Link href={`/profile/${user.username}`} className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
                  Profile
                </Link>
              )}
              <Link href="/account/password" className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
                Change Password
              </Link>
              <button onClick={() => void signOutAndStay()} className="rounded px-2 py-2 text-left hover:bg-white/10">
                Sign Out
              </button>
            </>
          ) : (
            <Link href={signInHref} className="rounded px-2 py-2 hover:bg-white/10" onClick={() => setOpen(false)}>
              Sign in
            </Link>
          )}
        </nav>
      ) : null}
    </header>
  );
}
