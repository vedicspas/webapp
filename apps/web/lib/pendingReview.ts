import { fileWithCanonicalName } from "@/lib/photoValidate";

const DB_NAME = "vedic-pending-review";
const STORE = "drafts";

type StoredFile = { name: string; type: string; lastModified: number; blob: Blob };
export type PendingReviewDraft = { payload: unknown; files: File[] };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open review draft storage"));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Review draft storage failed"));
  });
}

export async function savePendingReview(slug: string, payload: unknown, files: File[]): Promise<void> {
  const canonical = await Promise.all(
    files.map((file) => fileWithCanonicalName(file, file.name, file.type, file.lastModified))
  );
  const db = await openDb();
  try {
    const draft: { payload: unknown; files: StoredFile[] } = {
      payload,
      files: canonical.map((file) => ({
        name: file.name,
        type: file.type,
        lastModified: file.lastModified,
        blob: file,
      })),
    };
    await idbRequest(db.transaction(STORE, "readwrite").objectStore(STORE).put(draft, slug));
  } finally {
    db.close();
  }
}

export async function loadPendingReview(slug: string): Promise<PendingReviewDraft | null> {
  const db = await openDb();
  try {
    const draft = await idbRequest<{ payload: unknown; files?: StoredFile[] } | undefined>(
      db.transaction(STORE, "readonly").objectStore(STORE).get(slug)
    );
    if (!draft?.payload) return null;
    const files = await Promise.all(
      (draft.files ?? []).map((file) =>
        fileWithCanonicalName(file.blob, file.name, file.type, file.lastModified)
      )
    );
    return { payload: draft.payload, files };
  } finally {
    db.close();
  }
}

export async function clearPendingReview(slug: string): Promise<void> {
  const db = await openDb();
  try {
    await idbRequest(db.transaction(STORE, "readwrite").objectStore(STORE).delete(slug));
  } finally {
    db.close();
  }
}
