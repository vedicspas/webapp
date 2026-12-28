"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";

export function Footer() {
  const { data: session } = useSession();
  const listClinicHref = session?.appUser?.role === "admin" ? "/admin/spas/new" : "/list-spa";

  return (
    <footer className="mt-16 bg-veda-950 text-veda-200">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <img src="/logo-ayurvedaadvisor.svg" alt="AyurvedaAdvisor" className="mb-2 h-8 w-auto" />
          <p>
            Discover, review and book authentic Ayurvedic clinics, panchakarma centers and wellness
            retreats around the world.
          </p>
        </div>
        <div>
          <p className="mb-2 font-semibold text-white">Explore</p>
          <ul className="space-y-1">
            <li><Link href="/spas" className="hover:text-white">All clinics</Link></li>
            <li><Link href="/spas?sort=rating" className="hover:text-white">Top rated</Link></li>
            <li><Link href="/wishlist" className="hover:text-white">Your wishlist</Link></li>
          </ul>
        </div>
        <div>
          <p className="mb-2 font-semibold text-white">For clinic owners</p>
          <ul className="space-y-1">
            <li><Link href="/vendor" className="hover:text-white">Vendor dashboard</Link></li>
            <li><Link href={listClinicHref} className="hover:text-white">List your clinic</Link></li>
          </ul>
        </div>
        <div>
          <p className="mb-2 font-semibold text-white">Company</p>
          <ul className="space-y-1">
            <li><Link href="/contact" className="hover:text-white">Contact us</Link></li>
            <li><Link href="/privacy-policy" className="hover:text-white">Privacy policy</Link></li>
            <li><Link href="/terms-of-use" className="hover:text-white">Terms of use</Link></li>
          </ul>
        </div>
      </div>
      <p className="border-t border-white/10 py-4 text-center text-xs text-veda-400">
        &copy; {new Date().getFullYear()} AyurvedaAdvisor.com
      </p>
    </footer>
  );
}
