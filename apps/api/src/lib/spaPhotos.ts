import type { SpaPhoto } from "@vedic/shared";
import { staticCache } from "../cache/staticCache.js";
import { execute, query, queryOne } from "../db/pool.js";
import { publicPhotoUrl, saveSpaPhotoFile } from "./uploads.js";

export const SPA_PHOTO_SELECT = `SELECT p.id, p.url, p.alt, p.sort_order AS sortOrder,
  p.category_id AS categoryId, c.name AS categoryName
 FROM spa_photos p
 LEFT JOIN photo_categories c ON c.id = p.category_id`;

export function toPublicSpaPhoto(p: {
  id: number;
  url: string;
  alt: string;
  sortOrder?: number;
  categoryId?: number | null;
  categoryName?: string | null;
}): SpaPhoto {
  const title = p.alt ?? "";
  return {
    id: p.id,
    url: publicPhotoUrl(p.url) ?? p.url,
    title,
    alt: title,
    sortOrder: Number(p.sortOrder ?? 0),
    categoryId: p.categoryId == null ? null : Number(p.categoryId),
    categoryName: p.categoryName ?? null,
  };
}

export function parseCategoryId(raw: string | number | null | undefined): number | null {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function resolveActiveCategoryId(raw: string | number | null | undefined): number | null {
  const id = parseCategoryId(raw);
  if (id == null) return null;
  return staticCache.photoCategories.some((c) => Number(c.id) === id) ? id : null;
}

export async function appendUploadedSpaPhoto(
  spaId: number,
  buffer: Buffer,
  mimeType: string,
  title: string,
  categoryId?: number | null
): Promise<{ id: number; url: string; title: string; alt: string; categoryId: number | null }> {
  const max = await queryOne<{ m: number }>(
    "SELECT COALESCE(MAX(sort_order), -1) AS m FROM spa_photos WHERE spa_id = ?",
    [spaId]
  );
  const nextOrder = Number(max?.m ?? -1) + 1;
  const saved = await saveSpaPhotoFile(spaId, buffer, mimeType);
  const caption = title.slice(0, 200);
  const cat = categoryId && Number.isInteger(categoryId) && categoryId > 0 ? categoryId : null;
  const result = await execute(
    "INSERT INTO spa_photos (spa_id, url, alt, sort_order, category_id) VALUES (?,?,?,?,?)",
    [spaId, saved.relativeUrl, caption, nextOrder, cat]
  );
  return {
    id: result.insertId,
    url: saved.absoluteUrl,
    title: caption,
    alt: caption,
    categoryId: cat,
  };
}

/** Lowest sort_order is the cover (search cards, listing gallery, OG image). */
export async function setSpaPhotoCover(spaId: number, photoId: number): Promise<boolean> {
  const owned = await queryOne<{ id: number }>(
    "SELECT id FROM spa_photos WHERE id = ? AND spa_id = ?",
    [photoId, spaId]
  );
  if (!owned) return false;
  const photos = await query<{ id: number }>(
    "SELECT id FROM spa_photos WHERE spa_id = ? ORDER BY sort_order, id",
    [spaId]
  );
  const ordered = [photoId, ...photos.map((p) => p.id).filter((id) => id !== photoId)];
  for (let i = 0; i < ordered.length; i++) {
    await execute("UPDATE spa_photos SET sort_order = ? WHERE id = ? AND spa_id = ?", [i, ordered[i], spaId]);
  }
  return true;
}

export function multipartField(file: { fields?: Record<string, unknown> }, names: string[]): string {
  for (const name of names) {
    const raw = file.fields?.[name];
    if (!raw) continue;
    const one = Array.isArray(raw) ? raw[0] : raw;
    if (one && typeof one === "object" && "value" in one) {
      return String((one as { value?: unknown }).value ?? "");
    }
  }
  return "";
}

export function categoryIdFromMultipart(file: {
  fields?: Record<string, unknown>;
}): { ok: true; id: number | null } | { ok: false } {
  const raw = multipartField(file, ["categoryId"]).trim();
  if (!raw) return { ok: true, id: null };
  const id = resolveActiveCategoryId(raw);
  if (id == null) return { ok: false };
  return { ok: true, id };
}
