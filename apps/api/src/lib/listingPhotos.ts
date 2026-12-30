import type { AuthUser } from "../plugins/auth.js";
import { execute, query, queryOne } from "../db/pool.js";
import { publicPhotoUrl } from "./uploads.js";
import type { ListingPhoto, ListingPhotoCounts, ListingPhotoPage, ListingPhotoSource } from "@vedic/shared";

export const GALLERY_PAGE_SIZE = 24;

export type GallerySource = "all" | "management" | "travellers";
export type GalleryChip = "all" | "other" | number;

export async function spaIdBySlug(slug: string): Promise<number | null> {
  const row = await queryOne<{ id: number }>(
    "SELECT id FROM spas WHERE slug = ? AND is_published = 1",
    [slug]
  );
  return row?.id ?? null;
}

export async function listingPhotoPermissions(
  spaId: number,
  user: AuthUser | null
): Promise<{ canFlag: boolean; canModerate: boolean; flaggedPhotoIds: number[] }> {
  const canModerate = user?.role === "admin";
  let canFlag = false;
  if (user && user.role === "vendor") {
    const owner = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM spas s
       JOIN vendors v ON v.id = s.vendor_id
       WHERE s.id = ? AND v.user_id = ?`,
      [spaId, user.id]
    );
    canFlag = Number(owner?.n ?? 0) > 0;
  }
  const flaggedPhotoIds =
    canFlag || canModerate
      ? (
          await query<{ photo_id: number }>(
            "SELECT DISTINCT photo_id FROM review_photo_flags WHERE spa_id = ? AND status = 'open'",
            [spaId]
          )
        ).map((r) => r.photo_id)
      : [];
  return { canFlag, canModerate, flaggedPhotoIds };
}

function chipClause(
  chip: GalleryChip,
  source: GallerySource
): { sql: string; values: unknown[] } {
  if (chip === "all") return { sql: "1=1", values: [] };
  if (typeof chip === "number") {
    return { sql: "x.source = 'management' AND x.categoryId = ?", values: [chip] };
  }
  if (source === "management") {
    return { sql: "x.source = 'management' AND x.categoryId IS NULL", values: [] };
  }
  if (source === "travellers") {
    return { sql: "x.source = 'traveller'", values: [] };
  }
  return { sql: "(x.source = 'traveller' OR (x.source = 'management' AND x.categoryId IS NULL))", values: [] };
}

export async function loadListingPhotos(opts: {
  spaId: number;
  source: GallerySource;
  chip: GalleryChip;
  page: number;
  pageSize: number;
  user: AuthUser | null;
}): Promise<ListingPhotoPage> {
  const { spaId, source, chip, user } = opts;
  const page = Math.max(1, opts.page);
  const pageSize = Math.min(48, Math.max(1, opts.pageSize));
  const offset = (page - 1) * pageSize;

  const includeManagement = source === "all" || source === "management";
  const includeTravellers = source === "all" || source === "travellers";

  const parts: string[] = [];
  const values: unknown[] = [];
  if (includeManagement) {
    parts.push(`
      SELECT
        CONCAT('m-', p.id) AS itemKey,
        p.id AS photoId,
        'management' AS source,
        CONVERT(p.url USING utf8mb4) AS url,
        CONVERT(p.alt USING utf8mb4) AS caption,
        p.category_id AS categoryId,
        CONVERT(c.name USING utf8mb4) AS categoryName,
        CAST(NULL AS DATETIME) AS postedAt,
        CONVERT(NULL USING utf8mb4) AS authorName,
        CAST(NULL AS UNSIGNED) AS reviewId,
        0 AS bucket,
        p.sort_order AS ordA,
        p.id AS ordB
      FROM spa_photos p
      LEFT JOIN photo_categories c ON c.id = p.category_id
      WHERE p.spa_id = ?`);
    values.push(spaId);
  }
  if (includeTravellers) {
    parts.push(`
      SELECT
        CONCAT('t-', rp.id) AS itemKey,
        rp.id AS photoId,
        'traveller' AS source,
        CONVERT(rp.url USING utf8mb4) AS url,
        CONVERT(rp.alt USING utf8mb4) AS caption,
        CAST(NULL AS UNSIGNED) AS categoryId,
        CONVERT(NULL USING utf8mb4) AS categoryName,
        rv.created_at AS postedAt,
        CONVERT(u.name USING utf8mb4) AS authorName,
        rv.id AS reviewId,
        1 AS bucket,
        UNIX_TIMESTAMP(rv.created_at) AS ordA,
        rp.id AS ordB
      FROM review_photos rp
      JOIN reviews rv ON rv.id = rp.review_id
      JOIN users u ON u.id = rv.user_id
      WHERE rv.spa_id = ? AND rv.status = 'published' AND rp.hidden_at IS NULL`);
    values.push(spaId);
  }
  if (parts.length === 0) {
    const emptyCounts = await loadListingPhotoCounts(spaId);
    const perms = await listingPhotoPermissions(spaId, user);
    return { items: [], page, pageSize, total: 0, counts: emptyCounts, ...perms };
  }

  const union = parts.join(" UNION ALL ");
  const filter = chipClause(chip, source);
  const fromFiltered = `SELECT * FROM (${union}) x WHERE ${filter.sql}`;
  const countRow = await queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM (${fromFiltered}) t`, [
    ...values,
    ...filter.values,
  ]);
  const total = Number(countRow?.n ?? 0);
  const rows = await query<{
    itemKey: string;
    photoId: number;
    source: ListingPhotoSource;
    url: string;
    caption: string;
    categoryId: number | null;
    categoryName: string | null;
    postedAt: Date | string | null;
    authorName: string | null;
    reviewId: number | null;
  }>(
    `${fromFiltered}
     ORDER BY x.bucket ASC,
       IF(x.bucket = 0, x.ordA, 0) ASC,
       IF(x.bucket = 1, x.ordA, 0) DESC,
       x.ordB ASC
     LIMIT ? OFFSET ?`,
    [...values, ...filter.values, pageSize, offset]
  );

  const items: ListingPhoto[] = rows.map((row) => ({
    key: row.itemKey,
    photoId: Number(row.photoId),
    source: row.source,
    url: publicPhotoUrl(row.url) ?? row.url,
    caption: row.caption ?? "",
    categoryId: row.categoryId == null ? null : Number(row.categoryId),
    categoryName: row.categoryName,
    postedAt: row.postedAt ? new Date(row.postedAt).toISOString() : null,
    authorName: row.authorName,
    reviewId: row.reviewId == null ? null : Number(row.reviewId),
  }));

  const [counts, perms] = await Promise.all([
    loadListingPhotoCounts(spaId),
    listingPhotoPermissions(spaId, user),
  ]);
  return { items, page, pageSize, total, counts, ...perms };
}

export async function loadListingPhotoCounts(spaId: number): Promise<ListingPhotoCounts> {
  const [management, travellers, categories, uncategorized] = await Promise.all([
    queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM spa_photos WHERE spa_id = ?", [spaId]),
    queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM review_photos rp
       JOIN reviews rv ON rv.id = rp.review_id
       WHERE rv.spa_id = ? AND rv.status = 'published' AND rp.hidden_at IS NULL`,
      [spaId]
    ),
    query<{ id: number; name: string; count: number }>(
      `SELECT c.id, c.name, COUNT(p.id) AS count
       FROM photo_categories c
       LEFT JOIN spa_photos p ON p.category_id = c.id AND p.spa_id = ?
       WHERE c.is_deleted = 0
       GROUP BY c.id, c.name
       ORDER BY c.sort_order, c.name`,
      [spaId]
    ),
    queryOne<{ n: number }>(
      "SELECT COUNT(*) AS n FROM spa_photos WHERE spa_id = ? AND category_id IS NULL",
      [spaId]
    ),
  ]);
  const managementN = Number(management?.n ?? 0);
  const travellersN = Number(travellers?.n ?? 0);
  const uncategorizedN = Number(uncategorized?.n ?? 0);
  return {
    all: managementN + travellersN,
    management: managementN,
    travellers: travellersN,
    other: uncategorizedN + travellersN,
    categories: categories.map((c) => ({ id: c.id, name: c.name, count: Number(c.count) })),
  };
}

export async function flagReviewPhoto(opts: {
  photoId: number;
  userId: number;
  role?: string;
}): Promise<{ ok: true } | { error: string; status: number }> {
  const row = await queryOne<{ spa_id: number; hidden_at: Date | string | null; vendor_user_id: number | null }>(
    `SELECT s.id AS spa_id, rp.hidden_at, v.user_id AS vendor_user_id
     FROM review_photos rp
     JOIN reviews rv ON rv.id = rp.review_id
     JOIN spas s ON s.id = rv.spa_id
     LEFT JOIN vendors v ON v.id = s.vendor_id
     WHERE rp.id = ? AND rv.status = 'published'`,
    [opts.photoId]
  );
  if (!row) return { error: "Photo not found", status: 404 };
  if (row.hidden_at) return { error: "This photo is no longer shown", status: 404 };
  const isOwner = Number(row.vendor_user_id) === Number(opts.userId);
  if (!isOwner && opts.role !== "admin") {
    return { error: "Only the clinic owner can flag this photo", status: 403 };
  }
  const open = await queryOne<{ id: number }>(
    "SELECT id FROM review_photo_flags WHERE photo_id = ? AND flagged_by = ? AND status = 'open'",
    [opts.photoId, opts.userId]
  );
  if (open) return { ok: true };
  await execute(
    "INSERT INTO review_photo_flags (photo_id, spa_id, flagged_by, status) VALUES (?,?,?,'open')",
    [opts.photoId, row.spa_id, opts.userId]
  );
  return { ok: true };
}

export async function hideReviewPhoto(photoId: number, adminUserId: number): Promise<boolean> {
  const row = await queryOne<{ id: number }>("SELECT id FROM review_photos WHERE id = ?", [photoId]);
  if (!row) return false;
  await execute(
    "UPDATE review_photos SET hidden_at = UTC_TIMESTAMP(), hidden_by = ? WHERE id = ?",
    [adminUserId, photoId]
  );
  await execute(
    `UPDATE review_photo_flags
     SET status = 'removed', resolved_at = UTC_TIMESTAMP(), resolved_by = ?
     WHERE photo_id = ? AND status = 'open'`,
    [adminUserId, photoId]
  );
  return true;
}

export async function dismissPhotoFlag(flagId: number, adminUserId: number): Promise<boolean> {
  const result = await execute(
    `UPDATE review_photo_flags
     SET status = 'dismissed', resolved_at = UTC_TIMESTAMP(), resolved_by = ?
     WHERE id = ? AND status = 'open'`,
    [adminUserId, flagId]
  );
  return result.affectedRows > 0;
}
