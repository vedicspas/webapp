"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useApi } from "@/lib/useApi";
import { toast } from "@/stores/toastStore";

interface PhotoCategory {
  id: number;
  name: string;
  usageCount: number;
}

const input = "mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm";

export default function AdminPhotoCategoriesPage() {
  const { data: session, status } = useSession();
  const { call, token, authStatus } = useApi();
  const isAdmin = session?.appUser?.role === "admin";
  const [items, setItems] = useState<PhotoCategory[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");

  const refresh = useCallback(async () => {
    const rows = await call<PhotoCategory[]>("/admin/photo-categories");
    setItems(rows);
    setLoaded(true);
  }, [call]);

  useEffect(() => {
    if (!token || !isAdmin) return;
    refresh().catch((err) => toast(err instanceof Error ? err.message : "Could not load categories", "error"));
  }, [token, isAdmin, refresh]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (name.length < 2) {
      toast("Enter a category name of at least 2 characters.", "error");
      return;
    }
    setBusy(true);
    try {
      await call("/admin/photo-categories", { method: "POST", body: { name } });
      setNewName("");
      toast("Category added.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add category", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(id: number) {
    const name = editingName.trim();
    if (name.length < 2) {
      toast("Enter a category name of at least 2 characters.", "error");
      return;
    }
    setBusy(true);
    try {
      await call(`/admin/photo-categories/${id}`, { method: "PATCH", body: { name } });
      setEditingId(null);
      toast("Category renamed.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not rename category", "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: PhotoCategory) {
    if (
      !window.confirm(
        `Delete “${row.name}”? Existing photos keep this label. It will no longer appear in the picker.`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await call(`/admin/photo-categories/${row.id}`, { method: "DELETE" });
      toast("Category deleted.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete category", "error");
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
    return <div className="mx-auto max-w-3xl px-4 py-16 text-foreground/60">Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <p className="text-sm">
        <Link href="/admin" className="text-veda-700 underline hover:text-veda-900">
          Admin dashboard
        </Link>
        {" · "}
        <Link href="/admin/photo-flags" className="text-veda-700 underline hover:text-veda-900">
          Photo flags
        </Link>
        {" · "}
        <Link href="/admin/accommodation-types" className="text-veda-700 underline hover:text-veda-900">
          Accommodation types
        </Link>
      </p>
      <h1 className="mt-3 text-2xl font-bold text-veda-900">Photo categories</h1>
      <p className="mt-2 text-sm text-foreground/60">
        One category per clinic photo. Delete hides the name from pickers; photos already labelled
        keep that category. Adding the same name again restores it.
      </p>

      <form onSubmit={add} className="mt-6 flex flex-wrap items-end gap-2 rounded-2xl border border-veda-100 bg-white p-4">
        <label className="min-w-[12rem] flex-1 text-sm font-medium">
          Add a category
          <input
            className={input}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={80}
            placeholder="e.g. Garden and grounds"
          />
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
          <li key={row.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
            {editingId === row.id ? (
              <input
                className="min-w-[10rem] flex-1 rounded-lg border border-veda-200 px-3 py-1.5 text-sm"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                maxLength={80}
                autoFocus
              />
            ) : (
              <span className="min-w-0 flex-1 font-medium text-veda-900">{row.name}</span>
            )}
            <span className="text-xs text-foreground/50">
              {row.usageCount} photo{row.usageCount === 1 ? "" : "s"}
            </span>
            {editingId === row.id ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  className="text-sm text-veda-700 underline"
                  onClick={() => saveEdit(row.id)}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="text-sm text-foreground/60 underline"
                  onClick={() => setEditingId(null)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="text-sm text-veda-700 underline"
                  onClick={() => {
                    setEditingId(row.id);
                    setEditingName(row.name);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="text-sm text-red-700 underline disabled:text-foreground/30"
                  onClick={() => remove(row)}
                >
                  Delete
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
