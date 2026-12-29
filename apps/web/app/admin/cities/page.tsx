"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useApi } from "@/lib/useApi";
import { toast } from "@/stores/toastStore";
import { useMetaStore } from "@/stores/metaStore";
import { RemotePhoto } from "@/components/RemotePhoto";
import { PHOTO_ACCEPT_WITH_GIF } from "@/lib/photoAccept";

interface AdminCity {
  id: number;
  countryId: number;
  countryName: string;
  name: string;
  lat: number;
  lng: number;
  photoUrl: string | null;
  showOnHome: boolean;
  spaCount: number;
  publishedSpaCount: number;
}

const input = "mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm";

export default function AdminCitiesPage() {
  const { data: session, status } = useSession();
  const { call, token, authStatus } = useApi();
  const countries = useMetaStore((s) => s.meta.countries);
  const isAdmin = session?.appUser?.role === "admin";
  const [items, setItems] = useState<AdminCity[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [countryId, setCountryId] = useState<number | "">("");
  const [showOnHome, setShowOnHome] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const [photoCityId, setPhotoCityId] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    const rows = await call<AdminCity[]>("/admin/cities");
    setItems(rows);
    setLoaded(true);
  }, [call]);

  useEffect(() => {
    if (!token || !isAdmin) return;
    refresh().catch((err) => toast(err instanceof Error ? err.message : "Could not load cities", "error"));
  }, [token, isAdmin, refresh]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (countryId === "" || name.trim().length < 2) {
      toast("Choose a country and enter a city name.", "error");
      return;
    }
    setBusy(true);
    try {
      await call("/admin/cities", {
        method: "POST",
        body: { countryId, name: name.trim(), showOnHome },
      });
      setName("");
      setShowOnHome(false);
      toast("City added.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add city", "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleHome(row: AdminCity) {
    setBusy(true);
    try {
      await call(`/admin/cities/${row.id}`, {
        method: "PATCH",
        body: { showOnHome: !row.showOnHome },
      });
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update city", "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: AdminCity) {
    if (row.spaCount > 0) {
      toast(
        `“${row.name}” is used by ${row.spaCount} clinic${row.spaCount === 1 ? "" : "s"} in the database.`,
        "error"
      );
      return;
    }
    if (!window.confirm(`Delete “${row.name}”?`)) return;
    setBusy(true);
    try {
      await call(`/admin/cities/${row.id}`, { method: "DELETE" });
      toast("City deleted.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete city", "error");
    } finally {
      setBusy(false);
    }
  }

  function pickPhoto(cityId: number) {
    setPhotoCityId(cityId);
    photoInput.current?.click();
  }

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || photoCityId == null) return;
    if (file.size > 8 * 1024 * 1024) {
      toast("Image is too large (max 8 MB). Prefer about 1200×900 JPEG.", "error");
      return;
    }
    setBusy(true);
    try {
      const data = new FormData();
      data.append("file", file);
      await call(`/admin/cities/${photoCityId}/photo`, { method: "POST", body: data });
      toast("Photo saved.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not upload photo", "error");
    } finally {
      setBusy(false);
      setPhotoCityId(null);
    }
  }

  async function clearPhoto(row: AdminCity) {
    setBusy(true);
    try {
      await call(`/admin/cities/${row.id}/photo`, { method: "DELETE" });
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not remove photo", "error");
    } finally {
      setBusy(false);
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

  if (status === "loading" || !loaded) {
    return <div className="mx-auto max-w-4xl px-4 py-16 text-foreground/60">Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <p className="text-sm">
        <Link href="/admin" className="text-veda-700 underline hover:text-veda-900">
          Admin dashboard
        </Link>
      </p>
      <h1 className="mt-3 text-2xl font-bold text-veda-900">Cities</h1>
      <p className="mt-2 text-sm text-foreground/60">
        New clinic cities are added here automatically, off the homepage, until you turn on{" "}
        <strong>Show on home</strong>. Photo tiles work best as landscape 4:3, about 1200×900, JPEG or WebP under 2
        MB (max 8 MB).
      </p>

      <input
        ref={photoInput}
        type="file"
        accept={PHOTO_ACCEPT_WITH_GIF}
        className="hidden"
        onChange={(e) => void onPhoto(e)}
      />

      <form
        onSubmit={add}
        className="mt-6 flex flex-wrap items-end gap-3 rounded-2xl border border-veda-100 bg-white p-4"
      >
        <label className="min-w-[10rem] flex-1 text-sm font-medium">
          Country
          <select
            className={input}
            value={countryId}
            onChange={(e) => setCountryId(e.target.value ? Number(e.target.value) : "")}
          >
            <option value="">Select…</option>
            {countries.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-[10rem] flex-1 text-sm font-medium">
          City name
          <input
            className={input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            placeholder="e.g. Rishikesh"
          />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            checked={showOnHome}
            onChange={(e) => setShowOnHome(e.target.checked)}
          />
          Show on home
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-veda-700 px-5 py-2 text-sm font-medium text-white hover:bg-veda-600 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Add"}
        </button>
      </form>

      <ul className="mt-5 divide-y divide-veda-100 overflow-hidden rounded-2xl border border-veda-100 bg-white">
        {items.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className="h-14 w-[4.5rem] shrink-0 overflow-hidden rounded-lg bg-veda-100">
              {row.photoUrl ? (
                <RemotePhoto src={row.photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-xs text-veda-600">
                  No photo
                </span>
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-veda-900">{row.name}</p>
              <p className="text-xs text-foreground/55">
                {row.countryName}
                {" · "}
                {row.spaCount} clinic{row.spaCount === 1 ? "" : "s"} in the database
                {row.spaCount > 0 ? ` (${row.publishedSpaCount} published)` : null}
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                row.showOnHome ? "bg-veda-100 text-veda-800" : "bg-neutral-100 text-foreground/60"
              }`}
              onClick={() => void toggleHome(row)}
            >
              {row.showOnHome ? "On home" : "Off home"}
            </button>
            <button
              type="button"
              disabled={busy}
              className="text-sm text-veda-700 underline"
              onClick={() => pickPhoto(row.id)}
            >
              Photo
            </button>
            {row.photoUrl ? (
              <button
                type="button"
                disabled={busy}
                className="text-sm text-foreground/60 underline"
                onClick={() => void clearPhoto(row)}
              >
                Clear photo
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy || row.spaCount > 0}
              className="text-sm text-red-700 underline disabled:text-foreground/30"
              onClick={() => void remove(row)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
