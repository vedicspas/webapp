"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useApi } from "@/lib/useApi";
import { toast } from "@/stores/toastStore";
import { ConfirmDialog } from "@/components/ConfirmDialog";

type DietaryStatus = "pending" | "active" | "suspended" | "deleted";

interface DietaryOption {
  id: number;
  name: string;
  origin: "admin" | "store";
  status: DietaryStatus;
  usageCount: number;
}

type Pending =
  | { kind: "delete"; id: number; name: string; usageCount: number }
  | { kind: "suspend"; id: number; name: string }
  | { kind: "restore"; id: number; name: string };

const input = "mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm";

const STATUS_LABEL: Record<DietaryStatus, string> = {
  pending: "Pending",
  active: "Active",
  suspended: "Suspended",
  deleted: "Deleted",
};

const STATUS_CLASS: Record<DietaryStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  active: "bg-veda-100 text-veda-800",
  suspended: "bg-slate-100 text-slate-700",
  deleted: "bg-red-50 text-red-700",
};

export default function AdminDietaryOptionsPage() {
  const { data: session, status } = useSession();
  const { call, token, authStatus } = useApi();
  const isAdmin = session?.appUser?.role === "admin";
  const [items, setItems] = useState<DietaryOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);

  const refresh = useCallback(async () => {
    const rows = await call<DietaryOption[]>("/admin/dietary-options");
    setItems(rows);
    setLoaded(true);
  }, [call]);

  useEffect(() => {
    if (!token || !isAdmin) return;
    refresh().catch((err) => toast(err instanceof Error ? err.message : "Could not load dietary options", "error"));
  }, [token, isAdmin, refresh]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (name.length < 2) {
      toast("Enter a name of at least 2 characters.", "error");
      return;
    }
    setBusy(true);
    try {
      await call("/admin/dietary-options", { method: "POST", body: { name } });
      setNewName("");
      toast("Dietary option added.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not add option", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(id: number) {
    const name = editingName.trim();
    if (name.length < 2) {
      toast("Enter a name of at least 2 characters.", "error");
      return;
    }
    setBusy(true);
    try {
      await call(`/admin/dietary-options/${id}`, { method: "PATCH", body: { name } });
      setEditingId(null);
      toast("Dietary option renamed.");
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not rename option", "error");
    } finally {
      setBusy(false);
    }
  }

  async function activate(row: DietaryOption) {
    setBusy(true);
    try {
      await call(`/admin/dietary-options/${row.id}/activate`, { method: "POST" });
      toast(`“${row.name}” is now available to all clinics.`);
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not activate option", "error");
    } finally {
      setBusy(false);
    }
  }

  async function unsuspend(row: DietaryOption) {
    setBusy(true);
    try {
      await call(`/admin/dietary-options/${row.id}/unsuspend`, { method: "POST" });
      toast(`“${row.name}” is active again.`);
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not unsuspend option", "error");
    } finally {
      setBusy(false);
    }
  }

  function confirmMessage(item: Pending): { title: string; message: string; confirmLabel: string } {
    if (item.kind === "delete") {
      return {
        title: `Delete “${item.name}”?`,
        message:
          item.usageCount > 0
            ? `This option will leave the picker. ${item.usageCount} clinic${item.usageCount === 1 ? "" : "s"} that already use it will keep showing it. You can restore later.`
            : "This option will leave the picker. You can restore later.",
        confirmLabel: "Delete",
      };
    }
    if (item.kind === "suspend") {
      return {
        title: `Suspend “${item.name}”?`,
        message:
          "Clinics will not be able to newly select it. Listings that already use it keep showing it. You can unsuspend later.",
        confirmLabel: "Suspend",
      };
    }
    return {
      title: `Restore “${item.name}”?`,
      message: "It will return to the picker if it is active, or stay pending until you activate it.",
      confirmLabel: "Restore",
    };
  }

  async function runPending() {
    if (!pending) return;
    setBusy(true);
    try {
      if (pending.kind === "delete") {
        await call(`/admin/dietary-options/${pending.id}`, { method: "DELETE" });
        toast("Dietary option deleted.");
      } else if (pending.kind === "suspend") {
        await call(`/admin/dietary-options/${pending.id}/suspend`, { method: "POST" });
        toast("Dietary option suspended.");
      } else {
        await call(`/admin/dietary-options/${pending.id}/restore`, { method: "POST" });
        toast("Dietary option restored.");
      }
      setPending(null);
      await refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update option", "error");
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

  const dialog = pending ? confirmMessage(pending) : null;
  const pendingCount = items.filter((row) => row.status === "pending").length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <p className="text-sm">
        <Link href="/admin" className="text-veda-700 underline hover:text-veda-900">
          Admin dashboard
        </Link>
        {" · "}
        <Link href="/admin/photo-categories" className="text-veda-700 underline hover:text-veda-900">
          Photo categories
        </Link>
        {" · "}
        <Link href="/admin/accommodation-types" className="text-veda-700 underline hover:text-veda-900">
          Accommodation types
        </Link>
        {" · "}
        <Link href="/admin/medical-conditions" className="text-veda-700 underline hover:text-veda-900">
          Medical conditions
        </Link>
      </p>
      <h1 className="mt-3 text-2xl font-bold text-veda-900">Dietary options</h1>
      <p className="mt-2 text-sm text-foreground/60">
        Master list for clinic stay details. Names clinics type themselves stay on that listing until
        you activate them for everyone. Suspend hides an option from new picks; delete does the same
        and marks it deleted, without removing it from clinics that already use it.
      </p>
      {pendingCount > 0 ? (
        <p className="mt-2 text-sm text-amber-800">
          {pendingCount} store-entered option{pendingCount === 1 ? "" : "s"} waiting for activation.
        </p>
      ) : null}

      <form onSubmit={add} className="mt-6 flex flex-wrap items-end gap-2 rounded-2xl border border-veda-100 bg-white p-4">
        <label className="min-w-[12rem] flex-1 text-sm font-medium">
          Add an option
          <input
            className={input}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={80}
            placeholder="e.g. Soy-free"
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
          <li
            key={row.id}
            className={`flex flex-wrap items-center gap-2 px-4 py-3 ${
              row.status === "deleted" || row.status === "suspended" ? "opacity-70" : ""
            }`}
          >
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
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[row.status]}`}>
              {STATUS_LABEL[row.status]}
            </span>
            <span className="rounded-full bg-veda-50 px-2 py-0.5 text-xs text-veda-800">
              {row.origin === "admin" ? "Admin" : "Store"}
            </span>
            <span className="text-xs text-foreground/50">
              {row.usageCount} listing{row.usageCount === 1 ? "" : "s"}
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
                {row.status === "pending" ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="text-sm font-medium text-veda-800 underline"
                    onClick={() => activate(row)}
                  >
                    Activate
                  </button>
                ) : null}
                {row.status === "suspended" ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="text-sm text-veda-700 underline"
                    onClick={() => unsuspend(row)}
                  >
                    Unsuspend
                  </button>
                ) : null}
                {row.status === "deleted" ? (
                  <button
                    type="button"
                    disabled={busy}
                    className="text-sm text-veda-700 underline"
                    onClick={() => setPending({ kind: "restore", id: row.id, name: row.name })}
                  >
                    Restore
                  </button>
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
                    {row.status === "active" ? (
                      <button
                        type="button"
                        disabled={busy}
                        className="text-sm text-veda-700 underline"
                        onClick={() => setPending({ kind: "suspend", id: row.id, name: row.name })}
                      >
                        Suspend
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      className="text-sm text-red-700 underline"
                      onClick={() =>
                        setPending({
                          kind: "delete",
                          id: row.id,
                          name: row.name,
                          usageCount: row.usageCount,
                        })
                      }
                    >
                      Delete
                    </button>
                  </>
                )}
              </>
            )}
          </li>
        ))}
      </ul>

      {dialog && pending ? (
        <ConfirmDialog
          open
          title={dialog.title}
          message={dialog.message}
          confirmLabel={dialog.confirmLabel}
          busy={busy}
          onConfirm={() => void runPending()}
          onCancel={() => {
            if (!busy) setPending(null);
          }}
        />
      ) : null}
    </div>
  );
}
