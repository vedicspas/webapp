import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { execute, query, queryOne } from "../db/pool.js";
import { staticCache } from "../cache/staticCache.js";
import { requireAuth } from "../plugins/auth.js";
import { assertCanModerate } from "../lib/reviewValidation.js";
import { EMAIL_TYPE_LABELS, type EmailType } from "../lib/mailer.js";
import { notifySpaOwnerForPublish } from "../lib/notify.js";
import { uniqueSlug } from "../lib/spaSlug.js";
import { allocateClinicCode } from "../lib/bookingRefs.js";
import { adminClaimRoutes } from "./claims.js";
import { adminInquiryRoutes } from "./inquiries.js";
import { OTHER_MEDICAL_CONDITION_CATEGORY } from "../db/lookups.js";
import {
  loadFeaturedAdmin,
  parseAdminNotes,
  parseDisplayOrder,
  removeFeaturedSpa,
  upsertFeaturedSpa,
} from "../lib/featuredSpas.js";
import { amenityIdsBySpa, replaceSpaAmenities, replaceSpaOpenHours, saveSpaNameLists } from "../lib/spaQueries.js";
import { loadSpaStay, saveSpaStay } from "../lib/spaStay.js";
import {
  appendUploadedSpaPhoto,
  categoryIdFromMultipart,
  multipartField,
  resolveActiveCategoryId,
  SPA_PHOTO_SELECT,
  setSpaPhotoCover,
  toPublicSpaPhoto,
} from "../lib/spaPhotos.js";
import { dismissPhotoFlag, hideReviewPhoto } from "../lib/listingPhotos.js";
import { openFlaggedPhotoIds, photosByReview, withFlaggedPhotos } from "./reviews.js";
import { deleteLocalPhoto, publicPhotoUrl, saveCityPhotoFile } from "../lib/uploads.js";
import { ensureCity } from "../lib/cities.js";
import { decodeNameList } from "../lib/nameList.js";
import { loadSpaEditLog, recordSpaAdminEdit } from "../lib/spaEditLog.js";
import { DUPLICATE_CLINIC_CODE, findDuplicateClinics } from "../lib/clinicDuplicate.js";
import { optionalHttpUrl } from "../lib/httpUrl.js";

async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.method === "OPTIONS") return;
  await requireAuth(request, reply);
  if (reply.sent) return;
  if (request.user!.role !== "admin") {
    reply.code(403).send({ error: "Admin access required" });
  }
}

const PAGE_SIZES = [10, 20, 30, 40, 50] as const;

function pagination(query: unknown) {
  const raw = z
    .object({
      page: z.string().optional(),
      pageSize: z.string().optional(),
    })
    .parse(query);
  const page = Math.max(1, Number(raw.page ?? "1") || 1);
  const parsedSize = Number(raw.pageSize ?? "10") || 10;
  const pageSize = PAGE_SIZES.includes(parsedSize as (typeof PAGE_SIZES)[number])
    ? parsedSize
    : 10;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function csvIds(raw?: string): number[] {
  return (raw ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
}

const clinicFilters = z.object({
  clinicName: z.string().max(160).optional(),
  clinicId: z.string().max(12).optional(),
  vendorName: z.string().max(160).optional(),
  vendorId: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  categoryIds: z.string().optional(),
  featured: z.string().optional(),
  status: z.enum(["all", "unclaimed", "published", "waiting"]).optional(),
  origin: z.enum(["all", "admin", "vendor", "imported"]).optional(),
  page: z.string().optional(),
  pageSize: z.string().optional(),
});

function allCategories() {
  return staticCache.treatmentCategories.map((c) => ({ id: c.id, name: c.name }));
}

async function loadUnclaimedSpa(spaId: number) {
  if (!Number.isInteger(spaId) || spaId <= 0) return null;
  return queryOne<{
    id: number;
    vendor_id: number | null;
    is_published: number;
    slug: string;
  }>("SELECT id, vendor_id, is_published, slug FROM spas WHERE id = ?", [spaId]);
}

function rejectIfClaimed<T extends { vendor_id: number | null }>(
  spa: T | null,
  reply: FastifyReply
): spa is T & { vendor_id: null } {
  if (!spa) {
    reply.code(404).send({ error: "Clinic not found" });
    return false;
  }
  if (spa.vendor_id != null) {
    reply.code(409).send({ error: "This clinic has been claimed. The vendor edits it from their dashboard." });
    return false;
  }
  return true;
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAdmin);

  app.get("/admin/stats", async () => {
    const [row] = await query<Record<string, number>>(`
      SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM vendors WHERE status = 'pending') AS vendorsPending,
        (SELECT COUNT(*) FROM vendors WHERE status = 'approved') AS vendorsApproved,
        (SELECT COUNT(*) FROM vendors WHERE status = 'suspended') AS vendorsSuspended,
        (SELECT COUNT(*) FROM spas WHERE is_published = 1) AS spasPublished,
        (SELECT COUNT(*) FROM spas) AS spasTotal,
        (SELECT COUNT(*) FROM bookings) AS bookings,
        (SELECT COALESCE(SUM(total_minor), 0) FROM bookings
          WHERE status_id NOT IN (
            SELECT id FROM booking_statuses WHERE code IN ('cancelled','no_show')
          )) AS grossBookingMinor,
        (SELECT COALESCE(SUM(platform_fee_minor), 0) FROM bookings WHERE paid_minor > 0) AS platformFeesMinor,
        (SELECT COUNT(*) FROM reviews) AS reviews,
        (SELECT COUNT(*) FROM contact_messages WHERE is_read = 0) AS contactUnread,
        (SELECT COUNT(*) FROM spa_claims WHERE status = 'pending') AS claimsPending,
        (SELECT COUNT(*) FROM spa_inquiries) AS inquiries,
        (SELECT COUNT(*) FROM dietary_options
          WHERE is_deleted = 0 AND is_suspended = 0 AND is_active = 0) AS dietaryPending,
        (SELECT COUNT(*) FROM review_photo_flags WHERE status = 'open') AS photoFlagsOpen
    `);
    return row;
  });

  app.get("/admin/vendors", async (request) => {
    const q = z
      .object({
        name: z.string().max(160).optional(),
        email: z.string().max(160).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        page: z.string().optional(),
        pageSize: z.string().optional(),
      })
      .parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.name?.trim()) {
      where.push("(v.business_name LIKE ? OR u.name LIKE ?)");
      values.push(`%${q.name.trim()}%`, `%${q.name.trim()}%`);
    }
    if (q.email?.trim()) {
      where.push("u.email LIKE ?");
      values.push(`%${q.email.trim()}%`);
    }
    if (q.from) {
      where.push("DATE(v.created_at) >= ?");
      values.push(q.from);
    }
    if (q.to) {
      where.push("DATE(v.created_at) <= ?");
      values.push(q.to);
    }
    const whereSql = where.join(" AND ");
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM vendors v JOIN users u ON u.id = v.user_id WHERE ${whereSql}`,
      values
    );
    const items = await query(
      `SELECT v.id, v.business_name AS businessName, v.status,
         v.stripe_onboarded AS stripeOnboarded, v.created_at AS createdAt,
         u.name AS ownerName, u.email AS ownerEmail,
         (SELECT COUNT(*) FROM spas s WHERE s.vendor_id = v.id) AS spaCount,
         (SELECT COUNT(*) FROM spas s WHERE s.vendor_id = v.id AND s.is_published = 1) AS publishedCount
       FROM vendors v JOIN users u ON u.id = v.user_id
       WHERE ${whereSql}
       ORDER BY FIELD(v.status, 'pending', 'approved', 'suspended'), v.created_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    return { items, page, pageSize, total: Number(totalRow?.n ?? 0) };
  });

  app.patch("/admin/vendors/:id/status", async (request, reply) => {
    const vendorId = Number((request.params as { id: string }).id);
    const body = z
      .object({ status: z.enum(["pending", "approved", "suspended"]) })
      .parse(request.body);

    const vendor = await queryOne("SELECT id FROM vendors WHERE id = ?", [vendorId]);
    if (!vendor) return reply.code(404).send({ error: "Vendor not found" });

    await execute("UPDATE vendors SET status = ? WHERE id = ?", [body.status, vendorId]);
    if (body.status !== "approved") {
      await execute("UPDATE spas SET is_published = 0 WHERE vendor_id = ?", [vendorId]);
    }
    return { ok: true };
  });

  app.get("/admin/spas", async (request) => {
    const q = clinicFilters.parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const categoryIds = csvIds(q.categoryIds);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.clinicName?.trim()) {
      where.push("s.name LIKE ?");
      values.push(`%${q.clinicName.trim()}%`);
    }
    if (q.clinicId?.trim()) {
      where.push("s.clinic_code LIKE ?");
      values.push(`%${q.clinicId.trim().toUpperCase()}%`);
    }
    if (q.vendorName?.trim()) {
      where.push("v.business_name LIKE ?");
      values.push(`%${q.vendorName.trim()}%`);
    }
    const vendorId = Number(q.vendorId ?? "");
    if (Number.isInteger(vendorId) && vendorId > 0) {
      where.push("s.vendor_id = ?");
      values.push(vendorId);
    }
    if (q.from) {
      where.push("DATE(s.created_at) >= ?");
      values.push(q.from);
    }
    if (q.to) {
      where.push("DATE(s.created_at) <= ?");
      values.push(q.to);
    }
    if (categoryIds.length) {
      where.push(
        `s.id IN (SELECT spa_id FROM treatments WHERE category_id IN (${categoryIds.map(() => "?").join(",")}))`
      );
      values.push(...categoryIds);
    }
    const featuredOnly = q.featured === "1" || q.featured === "true";
    if (featuredOnly) {
      where.push("fs.spa_id IS NOT NULL");
    }
    if (q.status === "unclaimed") {
      where.push("s.vendor_id IS NULL");
    } else if (q.status === "published") {
      where.push("s.is_published = 1");
    } else if (q.status === "waiting") {
      where.push("s.vendor_id IS NOT NULL");
      where.push("s.is_published = 0");
    }
    if (q.origin && q.origin !== "all") {
      where.push("s.origin = ?");
      values.push(q.origin);
    }
    const whereSql = where.join(" AND ");
    const orderSql = featuredOnly
      ? "fs.display_order ASC, s.name ASC"
      : "s.created_at DESC";
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM spas s
       LEFT JOIN vendors v ON v.id = s.vendor_id
       LEFT JOIN featured_spas fs ON fs.spa_id = s.id
       WHERE ${whereSql}`,
      values
    );
    const rows = await query<{
      id: number;
      slug: string;
      name: string;
      clinic_code: string;
      city_id: number | null;
      city_name: string;
      is_published: number;
      origin: "vendor" | "admin" | "imported";
      vendor_id: number | null;
      business_name: string | null;
      vendor_status: string | null;
      pending_claims: number;
      inquiry_count: number;
      featured_order: number | null;
      phone: string | null;
      email: string | null;
      website: string | null;
      postal_code: string;
      created_at: Date | string;
      updated_at: Date | string | null;
      published_at: Date | string | null;
      rating_avg: number | null;
      rating_count: number | null;
    }>(
      `SELECT s.id, s.slug, s.name, s.clinic_code, s.city_id, s.city_name, s.is_published, s.origin,
         s.phone, s.email, s.website, s.postal_code, s.created_at, s.updated_at, s.published_at,
         v.id AS vendor_id, v.business_name, v.status AS vendor_status,
         (SELECT COUNT(*) FROM spa_claims c WHERE c.spa_id = s.id AND c.status = 'pending') AS pending_claims,
         (SELECT COUNT(*) FROM spa_inquiries n WHERE n.spa_id = s.id) AS inquiry_count,
         fs.display_order AS featured_order,
         r.avg_rating AS rating_avg, r.cnt AS rating_count
       FROM spas s
       LEFT JOIN vendors v ON v.id = s.vendor_id
       LEFT JOIN featured_spas fs ON fs.spa_id = s.id
       LEFT JOIN (
         SELECT spa_id, ROUND(AVG(rating), 1) AS avg_rating, COUNT(*) AS cnt
         FROM reviews WHERE status = 'published' GROUP BY spa_id
       ) r ON r.spa_id = s.id
       WHERE ${whereSql}
       ORDER BY ${orderSql}
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        clinicCode: r.clinic_code,
        cityName: r.city_name || staticCache.city(r.city_id ?? 0)?.name || "",
        postalCode: r.postal_code?.trim() || "",
        isPublished: Boolean(r.is_published),
        origin: r.origin,
        phone: r.phone,
        email: r.email,
        website: r.website,
        vendorId: r.vendor_id,
        vendorName: r.business_name,
        vendorStatus: r.vendor_status,
        isUnclaimed: r.vendor_id == null,
        pendingClaims: Number(r.pending_claims ?? 0),
        inquiryCount: Number(r.inquiry_count ?? 0),
        featuredOrder: r.featured_order == null ? null : Number(r.featured_order),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
        ratingAvg: Number(r.rating_avg ?? 0),
        ratingCount: Number(r.rating_count ?? 0),
      })),
      categories: allCategories(),
      page,
      pageSize,
      total: Number(totalRow?.n ?? 0),
    };
  });

  app.patch("/admin/spas/:id", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    const body = z.object({ isPublished: z.boolean() }).parse(request.body);

    if (body.isPublished) {
      const spa = await queryOne<{ vendor_id: number | null; status: string | null }>(
        "SELECT s.vendor_id, v.status FROM spas s LEFT JOIN vendors v ON v.id = s.vendor_id WHERE s.id = ?",
        [spaId]
      );
      if (!spa) return reply.code(404).send({ error: "Clinic not found" });
      if (spa.vendor_id != null && spa.status !== "approved") {
        return reply.code(409).send({ error: "Vendor is not approved" });
      }
    }
    const before = await queryOne<{ is_published: number }>(
      "SELECT is_published FROM spas WHERE id = ?",
      [spaId]
    );
    const result = await execute(
      `UPDATE spas SET is_published = ?,
         published_at = IF(? = 1 AND is_published = 0, UTC_TIMESTAMP(), published_at)
       WHERE id = ?`,
      [body.isPublished ? 1 : 0, body.isPublished ? 1 : 0, spaId]
    );
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Clinic not found" });
    if (body.isPublished && !before?.is_published) {
      await notifySpaOwnerForPublish(spaId, true);
    }
    return { ok: true };
  });

  app.get("/admin/reviews", async (request) => {
    const q = clinicFilters.parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const categoryIds = csvIds(q.categoryIds);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.clinicName?.trim()) {
      where.push("s.name LIKE ?");
      values.push(`%${q.clinicName.trim()}%`);
    }
    if (q.clinicId?.trim()) {
      where.push("s.clinic_code LIKE ?");
      values.push(`%${q.clinicId.trim().toUpperCase()}%`);
    }
    if (q.from) {
      where.push("DATE(rv.created_at) >= ?");
      values.push(q.from);
    }
    if (q.to) {
      where.push("DATE(rv.created_at) <= ?");
      values.push(q.to);
    }
    if (categoryIds.length) {
      where.push(
        `s.id IN (SELECT spa_id FROM treatments WHERE category_id IN (${categoryIds.map(() => "?").join(",")}))`
      );
      values.push(...categoryIds);
    }
    const whereSql = where.join(" AND ");
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM reviews rv JOIN users u ON u.id = rv.user_id JOIN spas s ON s.id = rv.spa_id
       WHERE ${whereSql}`,
      values
    );
    const items = await query<{
      id: number;
      rating: number;
      title: string;
      body: string;
      status: "published" | "hidden";
      createdAt: Date;
      moderatedAt: Date | null;
      moderationReason: string | null;
      authorName: string;
      authorEmail: string;
      spaName: string;
      spaSlug: string;
      clinicCode: string;
    }>(
      `SELECT rv.id, rv.rating, rv.title, rv.body, rv.status, rv.created_at AS createdAt,
         rv.moderated_at AS moderatedAt, rv.moderation_reason AS moderationReason,
         u.name AS authorName, u.email AS authorEmail,
         s.name AS spaName, s.slug AS spaSlug, s.clinic_code AS clinicCode
       FROM reviews rv
       JOIN users u ON u.id = rv.user_id
       JOIN spas s ON s.id = rv.spa_id
       WHERE ${whereSql}
       ORDER BY rv.created_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    const photos = await photosByReview(items.map((r) => r.id));
    const flagged = await openFlaggedPhotoIds([...photos.values()].flat().map((p) => p.id));
    return {
      items: items.map((r) => ({
        ...r,
        photos: withFlaggedPhotos(photos.get(r.id) ?? [], flagged),
      })),
      categories: allCategories(),
      page,
      pageSize,
      total: Number(totalRow?.n ?? 0),
    };
  });

  app.patch("/admin/reviews/:id", async (request, reply) => {
    try {
      assertCanModerate(request.user);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 403;
      return reply.code(status).send({ error: err instanceof Error ? err.message : "Forbidden" });
    }
    const reviewId = Number((request.params as { id: string }).id);
    const body = z
      .object({
        status: z.enum(["published", "hidden"]),
        reason: z.string().trim().max(500).optional(),
      })
      .parse(request.body);

    const current = await queryOne<{ status: "published" | "hidden" }>(
      "SELECT status FROM reviews WHERE id = ?",
      [reviewId]
    );
    if (!current) return reply.code(404).send({ error: "Review not found" });

    await execute(
      `UPDATE reviews SET status = ?, moderated_at = UTC_TIMESTAMP(), moderated_by = ?, moderation_reason = ?
       WHERE id = ?`,
      [body.status, request.user!.id, body.reason ?? null, reviewId]
    );
    await execute(
      `INSERT INTO review_moderation_events (review_id, admin_user_id, from_status, to_status, reason)
       VALUES (?,?,?,?,?)`,
      [reviewId, request.user!.id, current.status, body.status, body.reason ?? null]
    );
    return { ok: true };
  });

  app.delete("/admin/reviews/:id", async (request, reply) => {
    const reviewId = Number((request.params as { id: string }).id);
    const result = await execute("DELETE FROM reviews WHERE id = ?", [reviewId]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Review not found" });
    return { ok: true };
  });

  app.get("/admin/bookings", async (request) => {
    const q = clinicFilters.parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const categoryIds = csvIds(q.categoryIds);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.clinicName?.trim()) {
      where.push("s.name LIKE ?");
      values.push(`%${q.clinicName.trim()}%`);
    }
    if (q.clinicId?.trim()) {
      where.push("s.clinic_code LIKE ?");
      values.push(`%${q.clinicId.trim().toUpperCase()}%`);
    }
    if (q.from) {
      where.push("DATE(b.starts_at) >= ?");
      values.push(q.from);
    }
    if (q.to) {
      where.push("DATE(b.starts_at) <= ?");
      values.push(q.to);
    }
    if (categoryIds.length) {
      where.push(`t.category_id IN (${categoryIds.map(() => "?").join(",")})`);
      values.push(...categoryIds);
    }
    const whereSql = where.join(" AND ");
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n
       FROM bookings b
       JOIN spas s ON s.id = b.spa_id
       JOIN treatments t ON t.id = b.treatment_id
       JOIN users u ON u.id = b.user_id
       WHERE ${whereSql}`,
      values
    );
    const items = await query<{
      id: number;
      code: string;
      startsAt: string;
      createdAt: string;
      partySize: number;
      totalMinor: number;
      paidMinor: number;
      platformFeeMinor: number;
      statusCode: string;
      paymentModeCode: string;
      spaName: string;
      clinicCode: string;
      treatmentName: string;
      treatmentCategoryId: number;
      guestName: string;
    }>(
      `SELECT b.id, b.code, b.starts_at AS startsAt, b.created_at AS createdAt, b.party_size AS partySize,
         b.total_minor AS totalMinor, b.paid_minor AS paidMinor,
         b.platform_fee_minor AS platformFeeMinor,
         bs.code AS statusCode, pm.code AS paymentModeCode,
         s.name AS spaName, s.clinic_code AS clinicCode, t.name AS treatmentName,
         t.category_id AS treatmentCategoryId, u.name AS guestName
       FROM bookings b
       JOIN booking_statuses bs ON bs.id = b.status_id
       JOIN payment_modes pm ON pm.id = b.payment_mode_id
       JOIN spas s ON s.id = b.spa_id
       JOIN treatments t ON t.id = b.treatment_id
       JOIN users u ON u.id = b.user_id
       WHERE ${whereSql}
       ORDER BY b.created_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    return {
      items: items.map((r) => ({
        ...r,
        treatmentCategoryName: staticCache.treatmentCategoryName(r.treatmentCategoryId),
      })),
      categories: allCategories(),
      page,
      pageSize,
      total: Number(totalRow?.n ?? 0),
    };
  });

  app.get("/admin/settings", async () => staticCache.siteSettings);

  app.put("/admin/settings", async (request) => {
    const body = z.object({
      contactEmail: z.string().max(255).optional().nullable(),
      contactPhone: z.string().max(32).optional().nullable(),
      adminDisplayName: z.string().max(80).optional().nullable(),
    }).parse(request.body);

    const email = body.contactEmail?.trim() || null;
    const phone = body.contactPhone?.trim() || null;
    const adminDisplayName = body.adminDisplayName?.trim() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw Object.assign(new Error("Invalid Contact Us email"), { statusCode: 400 });
    }

    await execute(
      `INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      ["contact_email", email]
    );
    await execute(
      `INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      ["contact_phone", phone]
    );
    if (body.adminDisplayName !== undefined) {
      await execute(
        `INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
        ["admin_display_name", adminDisplayName]
      );
    }
    await staticCache.reloadSiteSettings();
    return staticCache.siteSettings;
  });

  app.get("/admin/contact-messages", async (request) => {
    const q = z
      .object({
        name: z.string().max(120).optional(),
        email: z.string().max(255).optional(),
        page: z.string().optional(),
        pageSize: z.string().optional(),
      })
      .parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.name?.trim()) {
      where.push("name LIKE ?");
      values.push(`%${q.name.trim()}%`);
    }
    if (q.email?.trim()) {
      where.push("email LIKE ?");
      values.push(`%${q.email.trim()}%`);
    }
    const whereSql = where.join(" AND ");
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM contact_messages WHERE ${whereSql}`,
      values
    );
    const items = await query<{
      id: number;
      name: string;
      email: string;
      phone: string;
      subject: string;
      message: string;
      isRead: number;
      createdAt: string;
    }>(
      `SELECT id, name, email, phone, subject, message, is_read AS isRead, created_at AS createdAt
       FROM contact_messages
       WHERE ${whereSql}
       ORDER BY created_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    return {
      items: items.map((r) => ({ ...r, isRead: Boolean(r.isRead) })),
      page,
      pageSize,
      total: Number(totalRow?.n ?? 0),
    };
  });

  app.patch("/admin/contact-messages/:id/read", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("UPDATE contact_messages SET is_read = 1 WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Message not found" });
    return { ok: true };
  });

  app.delete("/admin/contact-messages/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("DELETE FROM contact_messages WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Message not found" });
    return { ok: true };
  });

  app.get("/admin/emails", async (request) => {
    const q = z
      .object({
        toEmail: z.string().max(255).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        page: z.string().optional(),
        pageSize: z.string().optional(),
      })
      .parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const where = ["1=1"];
    const values: unknown[] = [];
    if (q.toEmail?.trim()) {
      where.push("to_email LIKE ?");
      values.push(`%${q.toEmail.trim().toLowerCase()}%`);
    }
    if (q.from) {
      where.push("DATE(sent_at) >= ?");
      values.push(q.from);
    }
    if (q.to) {
      where.push("DATE(sent_at) <= ?");
      values.push(q.to);
    }
    const whereSql = where.join(" AND ");
    const totalRow = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM email_log WHERE ${whereSql}`,
      values
    );
    const rows = await query<{
      id: number;
      sentAt: Date | string;
      emailType: string;
      toEmail: string;
      fromEmail: string;
      subject: string;
      status: "sent" | "skipped" | "failed";
      error: string | null;
    }>(
      `SELECT id, sent_at AS sentAt, email_type AS emailType, to_email AS toEmail,
         from_email AS fromEmail, subject, status, error
       FROM email_log
       WHERE ${whereSql}
       ORDER BY sent_at DESC, id DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );
    return {
      items: rows.map((r) => ({
        ...r,
        sentAt: r.sentAt instanceof Date ? r.sentAt.toISOString() : String(r.sentAt),
        typeLabel: EMAIL_TYPE_LABELS[r.emailType as EmailType] ?? r.emailType,
      })),
      page,
      pageSize,
      total: Number(totalRow?.n ?? 0),
    };
  });

  app.get("/admin/emails/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const row = await queryOne<{
      id: number;
      sentAt: Date | string;
      emailType: string;
      toEmail: string;
      fromEmail: string;
      subject: string;
      htmlBody: string;
      textBody: string;
      status: "sent" | "skipped" | "failed";
      error: string | null;
    }>(
      `SELECT id, sent_at AS sentAt, email_type AS emailType, to_email AS toEmail,
         from_email AS fromEmail, subject, html_body AS htmlBody, text_body AS textBody,
         status, error
       FROM email_log WHERE id = ?`,
      [id]
    );
    if (!row) return reply.code(404).send({ error: "Email not found" });
    return {
      ...row,
      sentAt: row.sentAt instanceof Date ? row.sentAt.toISOString() : String(row.sentAt),
      typeLabel: EMAIL_TYPE_LABELS[row.emailType as EmailType] ?? row.emailType,
    };
  });

  app.delete("/admin/emails/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("DELETE FROM email_log WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Email not found" });
    return { ok: true };
  });

  app.get("/admin/accommodation-types", async () => {
    const rows = await query<{ id: number; name: string; usageCount: number }>(
      `SELECT t.id, t.name, COUNT(sat.spa_id) AS usageCount
       FROM accommodation_types t
       LEFT JOIN spa_accommodation_types sat ON sat.accommodation_type_id = t.id
       GROUP BY t.id, t.name
       ORDER BY t.name`
    );
    return rows.map((r) => ({ id: r.id, name: r.name, usageCount: Number(r.usageCount) }));
  });

  app.post("/admin/accommodation-types", async (request, reply) => {
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a type name." });
    try {
      const result = await execute("INSERT INTO accommodation_types (name) VALUES (?)", [name]);
      await staticCache.reload();
      return reply.code(201).send({ id: result.insertId, name, usageCount: 0 });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That accommodation type already exists." });
      }
      throw err;
    }
  });

  app.patch("/admin/accommodation-types/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a type name." });
    const existing = await queryOne<{ id: number }>("SELECT id FROM accommodation_types WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "Type not found" });
    try {
      await execute("UPDATE accommodation_types SET name = ? WHERE id = ?", [name, id]);
      await staticCache.reload();
      return { id, name };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That accommodation type already exists." });
      }
      throw err;
    }
  });

  app.delete("/admin/accommodation-types/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number }>("SELECT id FROM accommodation_types WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "Type not found" });
    const used = await queryOne<{ n: number }>(
      "SELECT COUNT(*) AS n FROM spa_accommodation_types WHERE accommodation_type_id = ?",
      [id]
    );
    const n = Number(used?.n ?? 0);
    if (n > 0) {
      return reply
        .code(409)
        .send({ error: `This type is used by ${n} listing${n === 1 ? "" : "s"}. Remove it there first.` });
    }
    await execute("DELETE FROM accommodation_types WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.get("/admin/photo-categories", async () => {
    const rows = await query<{ id: number; name: string; usageCount: number }>(
      `SELECT c.id, c.name, COUNT(p.id) AS usageCount
       FROM photo_categories c
       LEFT JOIN spa_photos p ON p.category_id = c.id
       WHERE c.is_deleted = 0
       GROUP BY c.id, c.name, c.sort_order
       ORDER BY c.sort_order, c.name`
    );
    return rows.map((r) => ({ id: r.id, name: r.name, usageCount: Number(r.usageCount) }));
  });

  app.post("/admin/photo-categories", async (request, reply) => {
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a category name." });
    const existing = await queryOne<{ id: number; isDeleted: number }>(
      "SELECT id, is_deleted AS isDeleted FROM photo_categories WHERE name = ?",
      [name]
    );
    if (existing) {
      if (!existing.isDeleted) {
        return reply.code(409).send({ error: "That photo category already exists." });
      }
      await execute("UPDATE photo_categories SET is_deleted = 0 WHERE id = ?", [existing.id]);
      await staticCache.reload();
      return reply.code(201).send({ id: existing.id, name, usageCount: 0 });
    }
    const max = await queryOne<{ m: number }>(
      "SELECT COALESCE(MAX(sort_order), 0) AS m FROM photo_categories"
    );
    const result = await execute("INSERT INTO photo_categories (name, sort_order) VALUES (?, ?)", [
      name,
      Number(max?.m ?? 0) + 1,
    ]);
    await staticCache.reload();
    return reply.code(201).send({ id: result.insertId, name, usageCount: 0 });
  });

  app.patch("/admin/photo-categories/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a category name." });
    const existing = await queryOne<{ id: number }>(
      "SELECT id FROM photo_categories WHERE id = ? AND is_deleted = 0",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "Category not found" });
    try {
      await execute("UPDATE photo_categories SET name = ? WHERE id = ?", [name, id]);
      await staticCache.reload();
      return { id, name };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That photo category already exists." });
      }
      throw err;
    }
  });

  app.delete("/admin/photo-categories/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number }>(
      "SELECT id FROM photo_categories WHERE id = ? AND is_deleted = 0",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "Category not found" });
    await execute("UPDATE photo_categories SET is_deleted = 1 WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.get("/admin/photo-flags", async (request) => {
    const q = z
      .object({
        page: z.string().optional(),
        pageSize: z.string().optional(),
      })
      .parse(request.query);
    const { page, pageSize, offset } = pagination(q);
    const [rows, countRow] = await Promise.all([
      query<{
        id: number;
        photoId: number;
        spaId: number;
        spaName: string;
        slug: string;
        url: string;
        caption: string;
        reviewId: number;
        flaggedByName: string;
        createdAt: Date | string;
      }>(
        `SELECT f.id, f.photo_id AS photoId, f.spa_id AS spaId, s.name AS spaName, s.slug,
           rp.url, rp.alt AS caption, rv.id AS reviewId, u.name AS flaggedByName,
           f.created_at AS createdAt
         FROM review_photo_flags f
         JOIN review_photos rp ON rp.id = f.photo_id
         JOIN reviews rv ON rv.id = rp.review_id
         JOIN spas s ON s.id = f.spa_id
         JOIN users u ON u.id = f.flagged_by
         WHERE f.status = 'open'
         ORDER BY f.created_at DESC
         LIMIT ? OFFSET ?`,
        [pageSize, offset]
      ),
      queryOne<{ n: number }>(
        "SELECT COUNT(*) AS n FROM review_photo_flags WHERE status = 'open'"
      ),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        url: publicPhotoUrl(r.url) ?? r.url,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      })),
      page,
      pageSize,
      total: Number(countRow?.n ?? 0),
    };
  });

  app.post("/admin/photo-flags/:id/dismiss", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ error: "Invalid flag" });
    const ok = await dismissPhotoFlag(id, request.user!.id);
    if (!ok) return reply.code(404).send({ error: "Flag not found" });
    return { ok: true };
  });

  app.post("/admin/review-photos/:photoId/hide", async (request, reply) => {
    const photoId = Number((request.params as { photoId: string }).photoId);
    if (!Number.isInteger(photoId) || photoId <= 0) {
      return reply.code(400).send({ error: "Invalid photo" });
    }
    const ok = await hideReviewPhoto(photoId, request.user!.id);
    if (!ok) return reply.code(404).send({ error: "Photo not found" });
    return { ok: true };
  });

  type DietaryRow = {
    id: number;
    name: string;
    origin: "admin" | "store";
    is_active: number;
    is_suspended: number;
    is_deleted: number;
    usageCount: number;
  };

  function mapDietary(row: DietaryRow) {
    const isActive = Boolean(row.is_active);
    const isSuspended = Boolean(row.is_suspended);
    const isDeleted = Boolean(row.is_deleted);
    const status = isDeleted ? "deleted" : isSuspended ? "suspended" : isActive ? "active" : "pending";
    return {
      id: row.id,
      name: row.name,
      origin: row.origin,
      isActive,
      isSuspended,
      isDeleted,
      status: status as "pending" | "active" | "suspended" | "deleted",
      usageCount: Number(row.usageCount),
    };
  }

  async function loadDietary(id: number) {
    return queryOne<DietaryRow>(
      `SELECT d.id, d.name, d.origin, d.is_active, d.is_suspended, d.is_deleted,
         COUNT(sd.spa_id) AS usageCount
       FROM dietary_options d
       LEFT JOIN spa_dietary_options sd ON sd.dietary_option_id = d.id
       WHERE d.id = ?
       GROUP BY d.id, d.name, d.origin, d.is_active, d.is_suspended, d.is_deleted`,
      [id]
    );
  }

  app.get("/admin/dietary-options", async () => {
    const rows = await query<DietaryRow>(
      `SELECT d.id, d.name, d.origin, d.is_active, d.is_suspended, d.is_deleted,
         COUNT(sd.spa_id) AS usageCount
       FROM dietary_options d
       LEFT JOIN spa_dietary_options sd ON sd.dietary_option_id = d.id
       GROUP BY d.id, d.name, d.origin, d.is_active, d.is_suspended, d.is_deleted
       ORDER BY
         CASE
           WHEN d.is_deleted = 1 THEN 3
           WHEN d.is_suspended = 1 THEN 2
           WHEN d.is_active = 0 THEN 0
           ELSE 1
         END,
         d.name`
    );
    return rows.map(mapDietary);
  });

  app.post("/admin/dietary-options", async (request, reply) => {
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a dietary option name." });
    const existing = await queryOne<{ id: number; is_active: number; is_deleted: number; is_suspended: number }>(
      "SELECT id, is_active, is_deleted, is_suspended FROM dietary_options WHERE LOWER(name) = ?",
      [name.toLowerCase()]
    );
    if (existing) {
      if (!existing.is_active || existing.is_deleted || existing.is_suspended) {
        await execute(
          "UPDATE dietary_options SET is_active = 1, is_suspended = 0, is_deleted = 0 WHERE id = ?",
          [existing.id]
        );
        await staticCache.reload();
        const row = await loadDietary(existing.id);
        return row ? mapDietary(row) : { id: existing.id, name };
      }
      return reply.code(409).send({ error: "That dietary option already exists." });
    }
    try {
      const result = await execute(
        `INSERT INTO dietary_options (name, origin, is_active, is_suspended, is_deleted)
         VALUES (?, 'admin', 1, 0, 0)`,
        [name]
      );
      await staticCache.reload();
      return reply.code(201).send({
        id: result.insertId,
        name,
        origin: "admin",
        isActive: true,
        isSuspended: false,
        isDeleted: false,
        status: "active",
        usageCount: 0,
      });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That dietary option already exists." });
      }
      throw err;
    }
  });

  app.patch("/admin/dietary-options/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length < 2) return reply.code(400).send({ error: "Enter a dietary option name." });
    const existing = await loadDietary(id);
    if (!existing) return reply.code(404).send({ error: "Dietary option not found" });
    try {
      await execute("UPDATE dietary_options SET name = ? WHERE id = ?", [name, id]);
      await staticCache.reload();
      const row = await loadDietary(id);
      return row ? mapDietary(row) : { id, name };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That dietary option already exists." });
      }
      throw err;
    }
  });

  app.post("/admin/dietary-options/:id/activate", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await loadDietary(id);
    if (!existing) return reply.code(404).send({ error: "Dietary option not found" });
    await execute(
      "UPDATE dietary_options SET is_active = 1, is_suspended = 0, is_deleted = 0 WHERE id = ?",
      [id]
    );
    await staticCache.reload();
    const row = await loadDietary(id);
    return row ? mapDietary(row) : { ok: true };
  });

  app.post("/admin/dietary-options/:id/suspend", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await loadDietary(id);
    if (!existing) return reply.code(404).send({ error: "Dietary option not found" });
    await execute("UPDATE dietary_options SET is_suspended = 1 WHERE id = ?", [id]);
    await staticCache.reload();
    const row = await loadDietary(id);
    return row ? mapDietary(row) : { ok: true };
  });

  app.post("/admin/dietary-options/:id/unsuspend", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await loadDietary(id);
    if (!existing) return reply.code(404).send({ error: "Dietary option not found" });
    await execute("UPDATE dietary_options SET is_suspended = 0 WHERE id = ?", [id]);
    await staticCache.reload();
    const row = await loadDietary(id);
    return row ? mapDietary(row) : { ok: true };
  });

  app.delete("/admin/dietary-options/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await loadDietary(id);
    if (!existing) return reply.code(404).send({ error: "Dietary option not found" });
    await execute("UPDATE dietary_options SET is_deleted = 1 WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.post("/admin/dietary-options/:id/restore", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("UPDATE dietary_options SET is_deleted = 0 WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Dietary option not found" });
    await staticCache.reload();
    const row = await loadDietary(id);
    return row ? mapDietary(row) : { ok: true };
  });

  type AdminCityRow = {
    id: number;
    countryId: number;
    countryName: string;
    name: string;
    lat: number;
    lng: number;
    photoUrl: string | null;
    showOnHome: number;
    spaCount: number;
    publishedSpaCount: number;
  };

  function mapAdminCity(row: AdminCityRow) {
    return {
      id: row.id,
      countryId: row.countryId,
      countryName: row.countryName,
      name: row.name,
      lat: Number(row.lat),
      lng: Number(row.lng),
      photoUrl: publicPhotoUrl(row.photoUrl),
      showOnHome: Boolean(row.showOnHome),
      spaCount: Number(row.spaCount),
      publishedSpaCount: Number(row.publishedSpaCount),
    };
  }

  const adminCitySelect = `SELECT c.id, c.country_id AS countryId, co.name AS countryName, c.name,
       c.lat, c.lng, c.photo_url AS photoUrl, c.show_on_home AS showOnHome,
       COUNT(s.id) AS spaCount,
       COALESCE(SUM(s.is_published = 1), 0) AS publishedSpaCount
     FROM cities c
     JOIN countries co ON co.id = c.country_id
     LEFT JOIN spas s ON s.city_id = c.id`;
  const adminCityGroup =
    "GROUP BY c.id, c.country_id, co.name, c.name, c.lat, c.lng, c.photo_url, c.show_on_home";

  function loadAdminCity(id: number) {
    return queryOne<AdminCityRow>(`${adminCitySelect} WHERE c.id = ? ${adminCityGroup}`, [id]);
  }

  app.get("/admin/cities", async () => {
    const rows = await query<AdminCityRow>(`${adminCitySelect} ${adminCityGroup} ORDER BY c.name`);
    return rows.map(mapAdminCity);
  });

  app.post("/admin/cities", async (request, reply) => {
    const body = z
      .object({
        countryId: z.number().int().positive(),
        name: z.string().min(2).max(100),
        lat: z.number().finite().nullable().optional(),
        lng: z.number().finite().nullable().optional(),
        showOnHome: z.boolean().optional(),
      })
      .parse(request.body);
    if (!staticCache.country(body.countryId)) {
      return reply.code(400).send({ error: "Unknown country" });
    }
    const name = body.name.trim().replace(/\s+/g, " ");
    try {
      const result = await execute(
        `INSERT INTO cities (country_id, name, lat, lng, show_on_home) VALUES (?,?,?,?,?)`,
        [
          body.countryId,
          name,
          body.lat ?? 0,
          body.lng ?? 0,
          body.showOnHome ? 1 : 0,
        ]
      );
      await staticCache.reload();
      const row = await loadAdminCity(result.insertId);
      return reply.code(201).send(row ? mapAdminCity(row) : { id: result.insertId, name });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That city already exists in this country." });
      }
      throw err;
    }
  });

  app.patch("/admin/cities/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z
      .object({
        countryId: z.number().int().positive().optional(),
        name: z.string().min(2).max(100).optional(),
        lat: z.number().finite().nullable().optional(),
        lng: z.number().finite().nullable().optional(),
        showOnHome: z.boolean().optional(),
      })
      .parse(request.body);
    const existing = await queryOne<{
      id: number;
      country_id: number;
      name: string;
      lat: number;
      lng: number;
      show_on_home: number;
    }>("SELECT id, country_id, name, lat, lng, show_on_home FROM cities WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "City not found" });
    const countryId = body.countryId ?? existing.country_id;
    if (!staticCache.country(countryId)) {
      return reply.code(400).send({ error: "Unknown country" });
    }
    const name = body.name?.trim().replace(/\s+/g, " ") ?? existing.name;
    const showOnHome = body.showOnHome === undefined ? existing.show_on_home : body.showOnHome ? 1 : 0;
    try {
      await execute(
        `UPDATE cities SET country_id = ?, name = ?, lat = ?, lng = ?, show_on_home = ?
         WHERE id = ?`,
        [countryId, name, body.lat ?? existing.lat, body.lng ?? existing.lng, showOnHome, id]
      );
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That city already exists in this country." });
      }
      throw err;
    }
    await staticCache.reload();
    const row = await loadAdminCity(id);
    return row ? mapAdminCity(row) : { ok: true };
  });

  app.post("/admin/cities/:id/photo", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number; photo_url: string | null }>(
      "SELECT id, photo_url FROM cities WHERE id = ?",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "City not found" });
    const file = await request.file();
    if (!file) return reply.code(400).send({ error: "Choose an image file to upload" });
    const buffer = await file.toBuffer();
    try {
      const saved = await saveCityPhotoFile(id, buffer, file.mimetype);
      if (existing.photo_url?.startsWith("/uploads/cities/")) {
        await deleteLocalPhoto(existing.photo_url);
      }
      await execute("UPDATE cities SET photo_url = ? WHERE id = ?", [saved.relativeUrl, id]);
      await staticCache.reload();
      return { id, photoUrl: saved.absoluteUrl };
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 400;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  app.delete("/admin/cities/:id/photo", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number; photo_url: string | null }>(
      "SELECT id, photo_url FROM cities WHERE id = ?",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "City not found" });
    if (existing.photo_url?.startsWith("/uploads/cities/")) {
      await deleteLocalPhoto(existing.photo_url);
    }
    await execute("UPDATE cities SET photo_url = NULL WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.delete("/admin/cities/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number }>("SELECT id FROM cities WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "City not found" });
    const used = await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM spas WHERE city_id = ?", [id]);
    const n = Number(used?.n ?? 0);
    if (n > 0) {
      return reply
        .code(409)
        .send({ error: `This city is used by ${n} listing${n === 1 ? "" : "s"}. Reassign them first.` });
    }
    const photo = await queryOne<{ photo_url: string | null }>("SELECT photo_url FROM cities WHERE id = ?", [id]);
    if (photo?.photo_url?.startsWith("/uploads/cities/")) {
      await deleteLocalPhoto(photo.photo_url);
    }
    await execute("DELETE FROM cities WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  function tidyLookupName(raw: string): string {
    return raw.trim().replace(/\s+/g, " ").slice(0, 80);
  }

  app.get("/admin/medical-conditions", async () => {
    const categories = await query<{
      id: number;
      name: string;
      sortOrder: number;
      isDeleted: number;
    }>(
      `SELECT id, name, sort_order AS sortOrder, is_deleted AS isDeleted
       FROM medical_condition_categories
       ORDER BY is_deleted, sort_order, name`
    );
    const conditions = await query<{
      id: number;
      categoryId: number;
      name: string;
      isDeleted: number;
      usageCount: number;
    }>(
      `SELECT mc.id, mc.category_id AS categoryId, mc.name, mc.is_deleted AS isDeleted,
              COUNT(tmc.treatment_id) AS usageCount
       FROM medical_conditions mc
       LEFT JOIN treatment_medical_conditions tmc ON tmc.medical_condition_id = mc.id
       GROUP BY mc.id, mc.category_id, mc.name, mc.is_deleted
       ORDER BY mc.is_deleted, mc.name`
    );
    const byCategory = new Map<number, typeof conditions>();
    for (const row of conditions) {
      const list = byCategory.get(row.categoryId) ?? [];
      list.push({ ...row, usageCount: Number(row.usageCount), isDeleted: Number(row.isDeleted) });
      byCategory.set(row.categoryId, list);
    }
    return categories.map((cat) => {
      const items = byCategory.get(cat.id) ?? [];
      return {
        id: cat.id,
        name: cat.name,
        sortOrder: cat.sortOrder,
        isDeleted: Boolean(Number(cat.isDeleted)),
        isOther: cat.name === OTHER_MEDICAL_CONDITION_CATEGORY,
        usageCount: items.reduce((sum, item) => sum + item.usageCount, 0),
        conditions: items.map((item) => ({
          id: item.id,
          name: item.name,
          isDeleted: Boolean(item.isDeleted),
          usageCount: item.usageCount,
        })),
      };
    });
  });

  app.post("/admin/medical-condition-categories", async (request, reply) => {
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = tidyLookupName(body.name);
    if (name.length < 2) return reply.code(400).send({ error: "Enter a category name." });
    const maxSort = await queryOne<{ n: number }>(
      "SELECT COALESCE(MAX(sort_order), 0) AS n FROM medical_condition_categories"
    );
    try {
      const result = await execute(
        "INSERT INTO medical_condition_categories (name, sort_order, is_deleted) VALUES (?, ?, 0)",
        [name, Number(maxSort?.n ?? 0) + 1]
      );
      await staticCache.reload();
      return reply.code(201).send({ id: result.insertId, name });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That category already exists." });
      }
      throw err;
    }
  });

  app.patch("/admin/medical-condition-categories/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = tidyLookupName(body.name);
    if (name.length < 2) return reply.code(400).send({ error: "Enter a category name." });
    const existing = await queryOne<{ id: number; name: string }>(
      "SELECT id, name FROM medical_condition_categories WHERE id = ?",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "Category not found" });
    if (existing.name === OTHER_MEDICAL_CONDITION_CATEGORY) {
      return reply.code(400).send({ error: "The Other category cannot be renamed." });
    }
    try {
      await execute("UPDATE medical_condition_categories SET name = ? WHERE id = ?", [name, id]);
      await staticCache.reload();
      return { id, name };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That category already exists." });
      }
      throw err;
    }
  });

  app.delete("/admin/medical-condition-categories/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number; name: string }>(
      "SELECT id, name FROM medical_condition_categories WHERE id = ?",
      [id]
    );
    if (!existing) return reply.code(404).send({ error: "Category not found" });
    if (existing.name === OTHER_MEDICAL_CONDITION_CATEGORY) {
      return reply.code(400).send({ error: "The Other category cannot be retired." });
    }
    await execute("UPDATE medical_condition_categories SET is_deleted = 1 WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.post("/admin/medical-condition-categories/:id/restore", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("UPDATE medical_condition_categories SET is_deleted = 0 WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Category not found" });
    await staticCache.reload();
    return { ok: true };
  });

  app.post("/admin/medical-conditions", async (request, reply) => {
    const body = z.object({ categoryId: z.number().int().positive(), name: z.string().min(2).max(80) }).parse(
      request.body
    );
    const name = tidyLookupName(body.name);
    if (name.length < 2) return reply.code(400).send({ error: "Enter a condition name." });
    const category = await queryOne<{ id: number }>(
      "SELECT id FROM medical_condition_categories WHERE id = ?",
      [body.categoryId]
    );
    if (!category) return reply.code(400).send({ error: "Unknown category" });
    try {
      const result = await execute(
        "INSERT INTO medical_conditions (category_id, name, is_deleted) VALUES (?, ?, 0)",
        [body.categoryId, name]
      );
      await staticCache.reload();
      return reply.code(201).send({ id: result.insertId, name, categoryId: body.categoryId });
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That condition already exists." });
      }
      throw err;
    }
  });

  app.patch("/admin/medical-conditions/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const body = z.object({ name: z.string().min(2).max(80) }).parse(request.body);
    const name = tidyLookupName(body.name);
    if (name.length < 2) return reply.code(400).send({ error: "Enter a condition name." });
    const existing = await queryOne<{ id: number }>("SELECT id FROM medical_conditions WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "Condition not found" });
    try {
      await execute("UPDATE medical_conditions SET name = ? WHERE id = ?", [name, id]);
      await staticCache.reload();
      return { id, name };
    } catch (err) {
      if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
        return reply.code(409).send({ error: "That condition already exists." });
      }
      throw err;
    }
  });

  app.delete("/admin/medical-conditions/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const existing = await queryOne<{ id: number }>("SELECT id FROM medical_conditions WHERE id = ?", [id]);
    if (!existing) return reply.code(404).send({ error: "Condition not found" });
    await execute("UPDATE medical_conditions SET is_deleted = 1 WHERE id = ?", [id]);
    await staticCache.reload();
    return { ok: true };
  });

  app.post("/admin/medical-conditions/:id/restore", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    const result = await execute("UPDATE medical_conditions SET is_deleted = 0 WHERE id = ?", [id]);
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Condition not found" });
    await staticCache.reload();
    return { ok: true };
  });

  const adminSpaBody = z.object({
    name: z.string().trim().min(3).max(160),
    shortDescription: z.string().trim().min(1).max(300),
    description: z.string().trim().min(1),
    addressLine: z.string().trim().min(1).max(255),
    postalCode: z.string().trim().max(20).optional().default(""),
    countryId: z.number().int().positive().nullable().optional(),
    state: z.string().trim().max(100).optional().default(""),
    cityName: z.string().trim().max(100).optional().default(""),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    email: z.union([z.string().email(), z.literal("")]).nullable().optional(),
    website: optionalHttpUrl,
    isPublished: z.boolean().optional().default(true),
    amenityIds: z.array(z.number().int().positive()).optional().default([]),
    amenitiesOther: z.union([z.string(), z.array(z.string())]).optional().default([]),
    treatmentNames: z.union([z.string(), z.array(z.string())]).optional().default([]),
    languages: z.array(z.string().max(80)).optional().default([]),
    dietaryOptions: z.array(z.string().max(80)).optional().default([]),
    airportPickup: z.enum(["on_request", "not_available"]).nullable().optional().default(null),
    accommodationTypeIds: z.array(z.number().int().positive()).optional().default([]),
    accommodationOther: z.string().max(200).nullable().optional().default(null),
    accessibility: z.string().max(2000).nullable().optional().default(null),
    familyAccommodation: z.enum(["on_request", "not_available"]).nullable().optional().default(null),
    openHours: z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6),
          openTime: z.string().regex(/^\d{2}:\d{2}$/),
          closeTime: z.string().regex(/^\d{2}:\d{2}$/),
        })
      )
      .optional()
      .default([]),
    confirmDuplicate: z.boolean().optional().default(false),
  });

  type AdminSpaBody = z.infer<typeof adminSpaBody>;

  async function adminDuplicateMatches(body: AdminSpaBody, excludeId?: number) {
    const email = body.email?.trim() ? body.email.trim() : null;
    const website = body.website?.trim() ? body.website.trim() : null;
    const existing = await query<{
      id: number;
      slug: string;
      name: string;
      address_line: string;
      city_name: string;
      country_id: number | null;
      postal_code: string;
      lat: number | null;
      lng: number | null;
      phone: string | null;
      email: string | null;
      website: string | null;
      origin: "vendor" | "admin" | "imported";
      vendor_id: number | null;
      is_published: number;
    }>(
      `SELECT id, slug, name, address_line, city_name, country_id, postal_code, lat, lng,
              phone, email, website, origin, vendor_id, is_published
       FROM spas`
    );
    return findDuplicateClinics(
      {
        name: body.name,
        addressLine: body.addressLine,
        cityName: body.cityName,
        countryId: body.countryId ?? null,
        postalCode: body.postalCode,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        phone: body.phone ?? null,
        email,
        website,
      },
      existing
        .filter((row) => row.id !== excludeId)
        .map((row) => ({
          id: row.id,
          slug: row.slug,
          name: row.name,
          addressLine: row.address_line,
          cityName: row.city_name,
          countryId: row.country_id,
          postalCode: row.postal_code,
          lat: row.lat,
          lng: row.lng,
          phone: row.phone,
          email: row.email,
          website: row.website,
          origin: row.origin,
          vendorId: row.vendor_id,
          isPublished: row.is_published,
        }))
    );
  }

  app.post("/admin/spas", async (request, reply) => {
    const body = adminSpaBody.parse(request.body);
    if (body.countryId && !staticCache.country(body.countryId)) {
      return reply.code(400).send({ error: "Unknown country" });
    }
    const cityId =
      body.countryId && body.cityName
        ? await ensureCity({
            countryId: body.countryId,
            name: body.cityName,
            lat: body.lat,
            lng: body.lng,
          })
        : null;
    const payAtSpa = staticCache.paymentModeByCode("pay_at_spa");
    const usd = staticCache.currencies.find((c) => c.code === "USD");
    if (!payAtSpa || !usd) return reply.code(500).send({ error: "Missing payment or currency lookup" });
    const email = body.email?.trim() ? body.email.trim() : null;
    const website = body.website?.trim() ? body.website.trim() : null;

    if (!body.confirmDuplicate) {
      const matches = await adminDuplicateMatches(body);
      if (matches.length > 0) {
        return reply.code(409).send({
          error: "Possible duplicate clinics",
          code: DUPLICATE_CLINIC_CODE,
          matches,
        });
      }
    }

    const slug = await uniqueSlug(body.name);
    const clinicCode = await allocateClinicCode();
    const result = await execute(
      `INSERT INTO spas
        (vendor_id, origin, clinic_code, slug, name, short_description, description, address_line, postal_code,
         country_id, state, city_name, city_id, lat, lng, phone, email, website,
         payment_mode_id, currency_id, is_published, published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        null,
        "admin",
        clinicCode,
        slug,
        body.name,
        body.shortDescription,
        body.description,
        body.addressLine,
        body.postalCode ?? "",
        body.countryId ?? null,
        body.state ?? "",
        body.cityName ?? "",
        cityId,
        body.lat ?? null,
        body.lng ?? null,
        body.phone?.trim() || null,
        email,
        website,
        payAtSpa.id,
        usd.id,
        body.isPublished ? 1 : 0,
        body.isPublished ? new Date() : null,
      ]
    );
    const spaId = result.insertId;
    await saveSpaStay(spaId, { ...body, dietaryCreatedBy: "admin" });
    await replaceSpaAmenities(spaId, body.amenityIds);
    await saveSpaNameLists(spaId, {
      amenitiesOther: body.amenitiesOther,
      treatmentNames: body.treatmentNames,
    });
    if (body.openHours.length > 0) {
      await replaceSpaOpenHours(spaId, body.openHours);
    }
    return reply.code(201).send({ id: spaId, slug, clinicCode });
  });

  app.get("/admin/spas/:id", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    const spaRow = await loadUnclaimedSpa(spaId);
    if (!rejectIfClaimed(spaRow, reply) || !spaRow) return;

    const spa = await queryOne<Record<string, unknown>>(
      `SELECT id, slug, name, clinic_code AS clinicCode, origin,
         short_description AS shortDescription, description,
         address_line AS addressLine, postal_code AS postalCode, country_id AS countryId, state,
         city_name AS cityName, city_id AS cityId, lat, lng,
         phone, email, website, is_published AS isPublished,
         amenities_other AS amenitiesOther, treatment_names AS listedTreatmentNames,
         updated_at AS updatedAt, updated_by_user_id AS updatedByUserId
       FROM spas WHERE id = ?`,
      [spaId]
    );
    if (!spa) return reply.code(404).send({ error: "Clinic not found" });

    const updatedById = Number(spa.updatedByUserId);
    const [hours, photos, stay, amenities, editLog, editor] = await Promise.all([
      query<{ weekday: number; openTime: string; closeTime: string }>(
        `SELECT weekday, TIME_FORMAT(open_time,'%H:%i') AS openTime, TIME_FORMAT(close_time,'%H:%i') AS closeTime
         FROM spa_open_hours WHERE spa_id = ? ORDER BY weekday`,
        [spaId]
      ),
      query<{
        id: number;
        url: string;
        alt: string;
        sortOrder: number;
        categoryId: number | null;
        categoryName: string | null;
      }>(`${SPA_PHOTO_SELECT} WHERE p.spa_id = ? ORDER BY p.sort_order, p.id`, [spaId]),
      loadSpaStay(spaId),
      amenityIdsBySpa([spaId]),
      loadSpaEditLog(spaId),
      Number.isInteger(updatedById) && updatedById > 0
        ? queryOne<{ name: string }>("SELECT name FROM users WHERE id = ?", [updatedById])
        : Promise.resolve(null),
    ]);

    return {
      id: spa.id,
      slug: spa.slug,
      clinicCode: spa.clinicCode,
      origin: spa.origin,
      name: spa.name,
      shortDescription: spa.shortDescription,
      description: spa.description,
      addressLine: spa.addressLine,
      postalCode: spa.postalCode ?? "",
      countryId: spa.countryId == null ? null : Number(spa.countryId),
      state: String(spa.state ?? ""),
      cityName:
        String(spa.cityName ?? "").trim() ||
        staticCache.city(Number(spa.cityId) || 0)?.name ||
        "",
      lat: spa.lat == null ? null : Number(spa.lat),
      lng: spa.lng == null ? null : Number(spa.lng),
      phone: spa.phone ? String(spa.phone) : "",
      email: spa.email ? String(spa.email) : "",
      website: spa.website ? String(spa.website) : "",
      isPublished: Boolean(spa.isPublished),
      amenityIds: amenities.get(spaId) ?? [],
      amenitiesOther: decodeNameList(spa.amenitiesOther == null ? null : String(spa.amenitiesOther)),
      listedTreatmentNames: decodeNameList(
        spa.listedTreatmentNames == null ? null : String(spa.listedTreatmentNames)
      ),
      openHours: hours,
      photos: photos.map(toPublicSpaPhoto),
      updatedAt: spa.updatedAt ? new Date(spa.updatedAt as Date | string).toISOString() : null,
      updatedByName: editor?.name?.trim() || null,
      editLog,
      ...stay,
    };
  });

  app.put("/admin/spas/:id", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    const spa = await loadUnclaimedSpa(spaId);
    if (!rejectIfClaimed(spa, reply) || !spa) return;

    const body = adminSpaBody.parse(request.body);
    if (body.countryId && !staticCache.country(body.countryId)) {
      return reply.code(400).send({ error: "Unknown country" });
    }
    const cityId =
      body.countryId && body.cityName
        ? await ensureCity({
            countryId: body.countryId,
            name: body.cityName,
            lat: body.lat,
            lng: body.lng,
          })
        : null;
    const email = body.email?.trim() ? body.email.trim() : null;
    const website = body.website?.trim() ? body.website.trim() : null;

    if (!body.confirmDuplicate) {
      const matches = await adminDuplicateMatches(body, spaId);
      if (matches.length > 0) {
        return reply.code(409).send({
          error: "Possible duplicate clinics",
          code: DUPLICATE_CLINIC_CODE,
          matches,
        });
      }
    }

    const result = await execute(
      `UPDATE spas SET name=?, short_description=?, description=?, address_line=?, postal_code=?,
         country_id=?, state=?, city_name=?, city_id=?, lat=?, lng=?, phone=?, email=?, website=?,
         is_published=?,
         published_at=IF(? = 1 AND is_published = 0, UTC_TIMESTAMP(), published_at)
       WHERE id = ? AND vendor_id IS NULL`,
      [
        body.name,
        body.shortDescription,
        body.description,
        body.addressLine,
        body.postalCode ?? "",
        body.countryId ?? null,
        body.state ?? "",
        body.cityName ?? "",
        cityId,
        body.lat ?? null,
        body.lng ?? null,
        body.phone?.trim() || null,
        email,
        website,
        body.isPublished ? 1 : 0,
        body.isPublished ? 1 : 0,
        spaId,
      ]
    );
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Clinic not found" });

    await saveSpaStay(spaId, { ...body, dietaryCreatedBy: "admin" });
    await replaceSpaAmenities(spaId, body.amenityIds);
    await saveSpaNameLists(spaId, {
      amenitiesOther: body.amenitiesOther,
      treatmentNames: body.treatmentNames,
    });
    await replaceSpaOpenHours(spaId, body.openHours);
    await recordSpaAdminEdit(spaId, request.user!.id, "updated");
    return { ok: true, slug: spa.slug };
  });

  app.post("/admin/spas/:id/photos", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    const spa = await loadUnclaimedSpa(spaId);
    if (!rejectIfClaimed(spa, reply) || !spa) return;
    const file = await request.file();
    if (!file) return reply.code(400).send({ error: "Choose an image file to upload" });
    const buffer = await file.toBuffer();
    const title = multipartField(file, ["title", "alt"]).slice(0, 200);
    const category = categoryIdFromMultipart(file);
    if (!category.ok) return reply.code(400).send({ error: "Unknown photo category" });
    try {
      const saved = await appendUploadedSpaPhoto(spaId, buffer, file.mimetype, title, category.id);
      await recordSpaAdminEdit(spaId, request.user!.id, "photo_added");
      return reply.code(201).send(saved);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode ?? 400;
      return reply.code(status).send({ error: (err as Error).message });
    }
  });

  app.patch("/admin/photos/:photoId", async (request, reply) => {
    const photoId = Number((request.params as { photoId: string }).photoId);
    if (!Number.isInteger(photoId) || photoId <= 0) {
      return reply.code(400).send({ error: "Invalid photo" });
    }
    const body = z
      .object({
        title: z.string().max(200).optional(),
        cover: z.boolean().optional(),
        categoryId: z.number().int().positive().nullable().optional(),
      })
      .parse(request.body);
    if (body.title === undefined && body.cover !== true && body.categoryId === undefined) {
      return reply.code(400).send({ error: "Nothing to update" });
    }
    if (body.categoryId != null && resolveActiveCategoryId(body.categoryId) == null) {
      return reply.code(400).send({ error: "Unknown photo category" });
    }
    const row = await queryOne<{ spa_id: number; vendor_id: number | null }>(
      `SELECT p.spa_id, s.vendor_id
       FROM spa_photos p JOIN spas s ON s.id = p.spa_id
       WHERE p.id = ?`,
      [photoId]
    );
    if (!row) return reply.code(404).send({ error: "Photo not found" });
    if (!rejectIfClaimed({ vendor_id: row.vendor_id }, reply)) return;
    if (body.title !== undefined) {
      await execute("UPDATE spa_photos SET alt = ? WHERE id = ?", [body.title, photoId]);
    }
    if (body.categoryId !== undefined) {
      await execute("UPDATE spa_photos SET category_id = ? WHERE id = ?", [body.categoryId, photoId]);
    }
    if (body.cover) {
      const ok = await setSpaPhotoCover(row.spa_id, photoId);
      if (!ok) return reply.code(404).send({ error: "Photo not found" });
    }
    await recordSpaAdminEdit(row.spa_id, request.user!.id, "updated");
    return { ok: true, title: body.title };
  });

  app.delete("/admin/photos/:photoId", async (request, reply) => {
    const photoId = Number((request.params as { photoId: string }).photoId);
    if (!Number.isInteger(photoId) || photoId <= 0) {
      return reply.code(400).send({ error: "Invalid photo" });
    }
    const row = await queryOne<{ url: string; spa_id: number; vendor_id: number | null }>(
      `SELECT p.url, p.spa_id, s.vendor_id
       FROM spa_photos p JOIN spas s ON s.id = p.spa_id
       WHERE p.id = ?`,
      [photoId]
    );
    if (!row) return reply.code(404).send({ error: "Photo not found" });
    if (!rejectIfClaimed({ vendor_id: row.vendor_id }, reply)) return;
    await execute("DELETE FROM spa_photos WHERE id = ?", [photoId]);
    await deleteLocalPhoto(row.url);
    await recordSpaAdminEdit(row.spa_id, request.user!.id, "photo_removed");
    return { ok: true };
  });

  app.get("/admin/spas/:id/featured", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(spaId) || spaId <= 0) {
      return reply.code(400).send({ error: "Invalid clinic" });
    }
    return loadFeaturedAdmin(spaId);
  });

  app.put("/admin/spas/:id/featured", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(spaId) || spaId <= 0) {
      return reply.code(400).send({ error: "Invalid clinic" });
    }
    const body = z
      .object({
        displayOrder: z.union([z.number(), z.string()]),
        adminNotes: z.string().max(1000).nullable().optional(),
      })
      .parse(request.body);
    const result = await upsertFeaturedSpa(
      spaId,
      parseDisplayOrder(body.displayOrder),
      parseAdminNotes(body.adminNotes ?? null),
      request.user!.id
    );
    return { ok: true, ...result };
  });

  app.delete("/admin/spas/:id/featured", async (request, reply) => {
    const spaId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(spaId) || spaId <= 0) {
      return reply.code(400).send({ error: "Invalid clinic" });
    }
    await removeFeaturedSpa(spaId, request.user!.id);
    return { ok: true };
  });

  app.get("/admin/consultation-views", async (request) => {
    const { page, pageSize, offset } = pagination(request.query);
    const [countRow] = await query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM online_consultation_views"
    );
    const items = await query<{
      id: number;
      spaId: number;
      spaName: string;
      clinicCode: string;
      userId: number;
      userName: string;
      userEmail: string;
      createdAt: string;
    }>(
      `SELECT v.id, v.spa_id AS spaId, s.name AS spaName, s.clinic_code AS clinicCode,
         v.user_id AS userId, u.name AS userName, u.email AS userEmail,
         v.created_at AS createdAt
       FROM online_consultation_views v
       JOIN spas s ON s.id = v.spa_id
       JOIN users u ON u.id = v.user_id
       ORDER BY v.created_at DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [pageSize, offset]
    );
    return {
      items: items.map((row) => ({
        ...row,
        createdAt: new Date(row.createdAt).toISOString(),
      })),
      page,
      pageSize,
      total: Number(countRow?.n ?? 0),
    };
  });

  await adminClaimRoutes(app);
  await adminInquiryRoutes(app);
}
