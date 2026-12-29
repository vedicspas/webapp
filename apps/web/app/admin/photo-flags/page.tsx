"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useApi } from "@/lib/useApi";
import { PaginationBar } from "@/components/PaginationBar";
import { RemotePhoto } from "@/components/RemotePhoto";
import { toast } from "@/stores/toastStore";
import { shortDate } from "@/lib/format";

interface PhotoFlag {
  id: number;
  photoId: number;
  spaId: number;
  spaName: string;
  slug: string;
  url: string;
  caption: string;
  reviewId: number;
  flaggedByName: string;
  createdAt: string;
}

interface Paged {
  items: PhotoFlag[];
  page: number;
  pageSize: number;
  total: number;
}

export default function AdminPhotoFlagsPage() {
  const { data: session, status } = useSession();
  const { call, token, authStatus } = useApi();
  const isAdmin = session?.appUser?.role === "admin";
  const [data, setData] = useState<Paged | null>(null);
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    const rows = await call<Paged>(`/admin/photo-flags?page=${page}&pageSize=20`);
    setData(rows);
  }, [call, page]);

  useEffect(() => {
    if (!token || !isAdmin) return;
    refresh().catch((err) => toast(err instanceof Error ? err.message : "Could not load flags", "error"));
  }, [token, isAdmin, refresh]);

  async function dismiss(id: number) {
    setBusyId(id);
    try {
      await call(`/admin/photo-flags/${id}/dismiss`, { method: "POST" });
      toast("Flag dismissed.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not dismiss flag", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function hide(flag: PhotoFlag) {
    if (!window.confirm("Take this photo down from the listing and reviews? The review stays.")) return;
    setBusyId(flag.id);
    try {
      await call(`/admin/review-photos/${flag.photoId}/hide`, { method: "POST" });
      toast("Photo taken down.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not take down photo", "error");
    } finally {
      setBusyId(null);
    }
  }

  if (authStatus === "unauthenticated" || (session && !isAdmin)) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-foreground/60">
        Admin access required.{" "}
        <Link href="/auth/signin" className="text-veda-600 underline">
          Sign in
        </Link>{" "}
        with an admin account.
      </div>
    );
  }

  if (status === "loading" || !data) {
    return <div className="mx-auto max-w-4xl px-4 py-16 text-foreground/60">Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <p className="text-sm">
        <Link href="/admin" className="text-veda-700 underline hover:text-veda-900">
          Admin dashboard
        </Link>
        {" · "}
        <Link href="/admin/photo-categories" className="text-veda-700 underline hover:text-veda-900">
          Photo categories
        </Link>
      </p>
      <h1 className="mt-3 text-2xl font-bold text-veda-900">Photo flags</h1>
      <p className="mt-2 text-sm text-foreground/60">
        Clinic owners flag traveller photos. Take a photo down, or dismiss the flag if it can stay.
      </p>

      {data.items.length === 0 ? (
        <p className="mt-6 rounded-2xl border border-veda-100 bg-white px-4 py-8 text-center text-sm text-foreground/60">
          No open photo flags.
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {data.items.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap gap-4 rounded-2xl border border-veda-100 bg-white p-4"
            >
              <div className="relative h-28 w-40 shrink-0 overflow-hidden rounded-lg bg-veda-50">
                <RemotePhoto src={row.url} alt={row.caption || row.spaName} className="h-full w-full object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <Link href={`/spas/${row.slug}`} className="font-medium text-veda-900 hover:underline">
                  {row.spaName}
                </Link>
                <p className="mt-1 text-sm text-foreground/70">{row.caption || "No caption"}</p>
                <p className="mt-1 text-xs text-foreground/50">
                  Flagged by {row.flaggedByName} · {shortDate(row.createdAt)}
                </p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void hide(row)}
                    className="text-sm text-red-700 underline disabled:opacity-50"
                  >
                    Take down
                  </button>
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void dismiss(row.id)}
                    className="text-sm text-veda-700 underline disabled:opacity-50"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <PaginationBar page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </div>
  );
}
