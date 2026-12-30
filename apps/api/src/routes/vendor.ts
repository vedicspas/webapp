import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { normalizeTreatmentDescription } from "@vedic/shared";
import { optionalHttpUrl } from "../lib/httpUrl.js";
import { execute, query, queryOne } from "../db/pool.js";
import { staticCache } from "../cache/staticCache.js";
import { requireAuth } from "../plugins/auth.js";
import { stripe } from "../lib/stripe.js";
import { config } from "../config.js";
import { deleteLocalPhoto } from "../lib/uploads.js";
import { toBooking } from "./bookings.js";
import { toReview, photosByReview, openFlaggedPhotoIds, withFlaggedPhotos } from "./reviews.js";
import { issueSessionForUserId } from "./auth.js";
import { ensureVendorAccount } from "../lib/vendorAccount.js";
import { amenityIdsBySpa, replaceSpaAmenities, replaceSpaOpenHours, saveSpaNameLists } from "../lib/spaQueries.js";
import {
  appendUploadedSpaPhoto,
  categoryIdFromMultipart,
  multipartField,
  resolveActiveCategoryId,
  SPA_PHOTO_SELECT,
  setSpaPhotoCover,
  toPublicSpaPhoto,
} from "../lib/spaPhotos.js";
import { decodeNameList } from "../lib/nameList.js";
import { loadSpaStay, saveSpaStay } from "../lib/spaStay.js";
import { allocateClinicCode, parseBookingRefInput } from "../lib/bookingRefs.js";
import { ensureCity } from "../lib/cities.js";
import { loadSpaOwner, notifyClinicSubmitted, notifySpaOwnerForPublish, notifyWelcomeVendor } from "../lib/notify.js";
import { addIsoDays, loadProgramRuns, maskFromWeekdays, padTime, weekdaysFromMask } from "../lib/treatmentSchedule.js";
import { loadTreatmentConditions, replaceTreatmentConditions } from "../lib/treatmentConditions.js";

interface VendorRow {
  id: number;
  user_id: number;
  business_name: string;
  status: "pending" | "approved" | "suspended";
  stripe_account_id: string | null;
  stripe_onboarded: number;
}

function vendorCanCollectOnline(vendor: VendorRow): boolean {
  return Boolean(stripe && vendor.stripe_onboarded);
}

function resolvedPaymentMode(vendor: VendorRow, requestedCode: string) {
  const requested = staticCache.paymentModeByCode(requestedCode);
  const fallback =
    staticCache.paymentModes.find((m) => !m.requiresOnlinePayment) ??
    staticCache.paymentModeByCode("pay_at_spa");
  if (!fallback) throw new Error("Missing pay_at_spa payment mode");
  if (!requested) return fallback;
  if (requested.requiresOnlinePayment && !vendorCanCollectOnline(vendor)) return fallback;
  return requested;
}

async function vendorFor(request: FastifyRequest): Promise<VendorRow | null> {
  return queryOne<VendorRow>(
    "SELECT id, user_id, business_name, status, stripe_account_id, stripe_onboarded FROM vendors WHERE user_id = ?",
    [request.user!.id]
  );
}

async function requireVendor(request: FastifyRequest, reply: FastifyReply): Promise<VendorRow | null> {
  const vendor = await vendorFor(request);
  if (!vendor) {
    reply.code(403).send({ error: "Vendor account required" });
    return null;
  }
  return vendor;
}

async function assertSpaOwnership(
  spaId: number,
  vendorId: number,
  reply: FastifyReply
): Promise<boolean> {
  const spa = await queryOne("SELECT id FROM spas WHERE id = ? AND vendor_id = ?", [spaId, vendorId]);
  if (!spa) {
    reply.code(404).send({ error: "Clinic not found" });
    return false;
  }
  return true;
}

const spaBodySchema = z.object({
  name: z.string().min(3).max(160),
  shortDescription: z.string().max(300).default(""),
  description: z.string().default(""),
  addressLine: z.string().max(255).default(""),
  postalCode: z.string().max(20).default(""),
  countryId: z.number().int().positive(),
  state: z.string().max(100).default(""),
  cityName: z.string().trim().min(1).max(100),
  cityId: z.number().int().positive().nullable().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  phone: z.string().max(32).nullable().default(null),
  email: z.string().email().nullable().default(null),
  website: optionalHttpUrl,
  offersOnlineConsultation: z.boolean().default(false),
  onlineConsultationUrl: optionalHttpUrl,
  shopifyCollectionHandle: z.string().max(160).nullable().default(null),
  paymentModeCode: z.enum(["full_prepay", "deposit", "booking_fee", "pay_at_spa"]),
  depositBps: z.number().int().min(500).max(10000).nullable().default(null),
  bookingFeeMinor: z.number().int().min(100).nullable().default(null),
  currencyCode: z.string().length(3).default("USD"),
  isPublished: z.boolean().default(false),
  languages: z.array(z.string().max(80)).optional().default([]),
  dietaryOptions: z.array(z.string().max(80)).optional().default([]),
  airportPickup: z.enum(["on_request", "not_available"]).nullable().optional().default(null),
  accommodationTypeIds: z.array(z.number().int().positive()).optional().default([]),
  accommodationOther: z.string().max(200).nullable().optional().default(null),
  amenityIds: z.array(z.number().int().positive()).optional().default([]),
  amenitiesOther: z.union([z.string(), z.array(z.string())]).optional().default([]),
  accessibility: z.string().max(2000).nullable().optional().default(null),
  familyAccommodation: z.enum(["on_request", "not_available"]).nullable().optional().default(null),
});


function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140);
}

export async function vendorRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  // ---- Vendor account ----

  app.post("/vendor/register", async (request, reply) => {
    const body = z.object({ businessName: z.string().min(2).max(160) }).parse(request.body);
    const existing = await vendorFor(request);
    if (existing) return reply.code(409).send({ error: "Already a vendor" });

    await ensureVendorAccount(request.user!.id, body.businessName);
    const session = await issueSessionForUserId(request.user!.id);
    await notifyWelcomeVendor(session.user.email, session.user.name);
    return reply.code(201).send(session);
  });

  app.get("/vendor/me", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;

    const spas = await query<{
      id: number;
      slug: string;
      name: string;
      city_id: number | null;
      city_name: string;
      payment_mode_id: number;
      is_published: number;
      clinic_code: string;
      offers_online_consultation: number;
    }>(
      `SELECT id, slug, name, city_id, city_name, payment_mode_id, is_published, clinic_code,
         offers_online_consultation
       FROM spas WHERE vendor_id = ? ORDER BY name`,
      [vendor.id]
    );

    const cancelled = staticCache.bookingStatusByCode("cancelled")?.id;
    const noShow = staticCache.bookingStatusByCode("no_show")?.id;
    const skipStatus = [cancelled, noShow].filter((id): id is number => typeof id === "number");
    const counts = spas.length
      ? await query<{ spa_id: number; todayCount: number; weekCount: number }>(
          `SELECT b.spa_id,
             SUM(CASE WHEN DATE(b.starts_at) = UTC_DATE() THEN 1 ELSE 0 END) AS todayCount,
             SUM(CASE WHEN DATE(b.starts_at) >= DATE_SUB(UTC_DATE(), INTERVAL WEEKDAY(UTC_DATE()) DAY)
                       AND DATE(b.starts_at) < DATE_ADD(DATE_SUB(UTC_DATE(), INTERVAL WEEKDAY(UTC_DATE()) DAY), INTERVAL 7 DAY)
                  THEN 1 ELSE 0 END) AS weekCount
           FROM bookings b
           WHERE b.spa_id IN (${spas.map(() => "?").join(",")})
             ${skipStatus.length ? `AND b.status_id NOT IN (${skipStatus.map(() => "?").join(",")})` : ""}
           GROUP BY b.spa_id`,
          [...spas.map((s) => s.id), ...skipStatus]
        )
      : [];
    const countBySpa = new Map(counts.map((c) => [c.spa_id, c]));
    const consultCounts = spas.length
      ? await query<{ spa_id: number; totalViews: number; uniqueViewers: number }>(
          `SELECT spa_id,
             COUNT(*) AS totalViews,
             COUNT(DISTINCT user_id) AS uniqueViewers
           FROM online_consultation_views
           WHERE spa_id IN (${spas.map(() => "?").join(",")})
           GROUP BY spa_id`,
          spas.map((s) => s.id)
        )
      : [];
    const consultBySpa = new Map(consultCounts.map((c) => [c.spa_id, c]));
    const ratings = spas.length
      ? await query<{ spa_id: number; avg_rating: number; cnt: number; unanswered: number }>(
          `SELECT rv.spa_id,
             ROUND(AVG(rv.rating), 1) AS avg_rating,
             COUNT(*) AS cnt,
             SUM(CASE WHEN rr.id IS NULL THEN 1 ELSE 0 END) AS unanswered
           FROM reviews rv
           LEFT JOIN review_responses rr ON rr.review_id = rv.id
           WHERE rv.status = 'published' AND rv.spa_id IN (${spas.map(() => "?").join(",")})
           GROUP BY rv.spa_id`,
          spas.map((s) => s.id)
        )
      : [];
    const ratingBySpa = new Map(ratings.map((r) => [r.spa_id, r]));

    return {
      id: vendor.id,
      businessName: vendor.business_name,
      status: vendor.status,
      stripeOnboarded: Boolean(vendor.stripe_onboarded),
      hasStripeAccount: Boolean(vendor.stripe_account_id),
      stripeConfigured: Boolean(stripe),
      spas: spas.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        clinicCode: s.clinic_code,
        cityName: s.city_name || staticCache.city(s.city_id ?? 0)?.name || "",
        paymentModeCode: staticCache.paymentMode(s.payment_mode_id)?.code,
        isPublished: Boolean(s.is_published),
        bookingsToday: Number(countBySpa.get(s.id)?.todayCount ?? 0),
        bookingsThisWeek: Number(countBySpa.get(s.id)?.weekCount ?? 0),
        offersOnlineConsultation: Boolean(s.offers_online_consultation),
        consultUniqueViewers: Number(consultBySpa.get(s.id)?.uniqueViewers ?? 0),
        consultTotalViews: Number(consultBySpa.get(s.id)?.totalViews ?? 0),
        ratingAvg: Number(ratingBySpa.get(s.id)?.avg_rating ?? 0),
        ratingCount: Number(ratingBySpa.get(s.id)?.cnt ?? 0),
        unansweredReviews: Number(ratingBySpa.get(s.id)?.unanswered ?? 0),
      })),
    };
  });

  app.get("/vendor/claims", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const rows = await query<{
      id: number;
      spa_id: number;
      status: string;
      contact_name: string;
      contact_email: string;
      contact_phone: string;
      relationship: string;
      notes: string | null;
      document_path: string | null;
      document_name: string | null;
      otp_verified_at: Date | string | null;
      submitted_at: Date | string | null;
      rejection_note: string | null;
      spa_name: string;
      slug: string;
      clinic_code: string;
    }>(
      `SELECT c.id, c.spa_id, c.status, c.contact_name, c.contact_email, c.contact_phone, c.relationship,
         c.notes, c.document_path, c.document_name, c.otp_verified_at, c.submitted_at, c.rejection_note,
         s.name AS spa_name, s.slug, s.clinic_code
       FROM spa_claims c JOIN spas s ON s.id = c.spa_id
       WHERE c.vendor_id = ?
       ORDER BY c.created_at DESC`,
      [vendor.id]
    );
    return rows.map((r) => ({
      id: r.id,
      spaId: r.spa_id,
      status: r.status,
      contactName: r.contact_name,
      contactEmail: r.contact_email,
      contactPhone: r.contact_phone,
      relationship: r.relationship,
      notes: r.notes,
      hasDocument: Boolean(r.document_path),
      documentName: r.document_name,
      otpVerified: Boolean(r.otp_verified_at),
      submittedAt: r.submitted_at,
      rejectionNote: r.rejection_note,
      spaName: r.spa_name,
      slug: r.slug,
      clinicCode: r.clinic_code,
    }));
  });

  // ---- Stripe Connect Express onboarding ----

  app.post("/vendor/stripe/onboard", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    if (!stripe) return reply.code(503).send({ error: "Stripe is not configured on this server" });

    let accountId = vendor.stripe_account_id;
    if (!accountId) {
      const account = await stripe.accounts.create({
        type: "express",
        email: request.user!.email,
        business_profile: { name: vendor.business_name },
        capabilities: { transfers: { requested: true }, card_payments: { requested: true } },
      });
      accountId = account.id;
      await execute("UPDATE vendors SET stripe_account_id = ? WHERE id = ?", [accountId, vendor.id]);
    }

    const link = await stripe.accountLinks.create({
      account: accountId,
      refresh_url: `${config.webOrigin}/vendor?stripe=refresh`,
      return_url: `${config.webOrigin}/vendor?stripe=return`,
      type: "account_onboarding",
    });
    return { url: link.url };
  });

  app.get("/vendor/stripe/status", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    if (!stripe || !vendor.stripe_account_id) {
      return { onboarded: Boolean(vendor.stripe_onboarded) };
    }
    const account = await stripe.accounts.retrieve(vendor.stripe_account_id);
    const onboarded = Boolean(account.charges_enabled && account.payouts_enabled);
    await execute("UPDATE vendors SET stripe_onboarded = ? WHERE id = ?", [
      onboarded ? 1 : 0,
      vendor.id,
    ]);
    return { onboarded };
  });

  // ---- Spa listings ----

  app.post("/vendor/spas", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const body = spaBodySchema.parse(request.body);
    if (body.isPublished && vendor.status !== "approved") {
      return reply
        .code(403)
        .send({ error: "Your vendor account is awaiting approval; you can prepare the listing but not publish it yet." });
    }

    const mode = resolvedPaymentMode(vendor, body.paymentModeCode);
    const currency = staticCache.currencies.find((c) => c.code === body.currencyCode);
    if (!currency) return reply.code(400).send({ error: "Unknown currency" });
    if (!staticCache.country(body.countryId)) return reply.code(400).send({ error: "Unknown country" });
    const cityId = await ensureCity({
      countryId: body.countryId,
      name: body.cityName,
      lat: body.lat,
      lng: body.lng,
    });
    const depositBps = mode.code === "deposit" ? body.depositBps : null;
    const bookingFeeMinor = mode.code === "booking_fee" ? body.bookingFeeMinor : null;

    let slug = slugify(body.name);
    if (await queryOne("SELECT id FROM spas WHERE slug = ?", [slug])) {
      slug = `${slug}-${Date.now().toString(36)}`;
    }

    const clinicCode = await allocateClinicCode();
    const result = await execute(
      `INSERT INTO spas
        (vendor_id, clinic_code, slug, name, short_description, description, address_line, postal_code,
         country_id, state, city_name, city_id,
         lat, lng, phone, email, website, offers_online_consultation, online_consultation_url,
         shopify_collection_handle, payment_mode_id, deposit_bps,
         booking_fee_minor, currency_id, is_published, published_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        vendor.id, clinicCode, slug, body.name, body.shortDescription, body.description, body.addressLine,
        body.postalCode, body.countryId, body.state.trim(), body.cityName.trim(), cityId,
        body.lat, body.lng, body.phone, body.email, body.website,
        body.offersOnlineConsultation ? 1 : 0, body.onlineConsultationUrl,
        body.shopifyCollectionHandle, mode.id, depositBps, bookingFeeMinor,
        currency.id, body.isPublished ? 1 : 0, body.isPublished ? new Date() : null,
      ]
    );
    await saveSpaStay(result.insertId, { ...body, dietaryCreatedBy: "store" });
    await replaceSpaAmenities(result.insertId, body.amenityIds);
    await saveSpaNameLists(result.insertId, { amenitiesOther: body.amenitiesOther });
    const owner = await loadSpaOwner(result.insertId);
    if (owner) {
      if (body.isPublished) {
        await notifySpaOwnerForPublish(result.insertId, true);
      } else {
        await notifyClinicSubmitted({
          to: owner.email,
          name: owner.name,
          clinicName: owner.spaName,
          clinicAddress: owner.address,
          spaId: result.insertId,
        });
      }
    }
    return reply.code(201).send({ id: result.insertId, slug, clinicCode });
  });

  app.put("/vendor/spas/:id", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const spaId = Number((request.params as { id: string }).id);
    if (!(await assertSpaOwnership(spaId, vendor.id, reply))) return;

    const body = spaBodySchema.parse(request.body);
    if (body.isPublished && vendor.status !== "approved") {
      return reply
        .code(403)
        .send({ error: "Your vendor account is awaiting approval; you can prepare the listing but not publish it yet." });
    }
    const mode = resolvedPaymentMode(vendor, body.paymentModeCode);
    const currency = staticCache.currencies.find((c) => c.code === body.currencyCode);
    if (!currency) return reply.code(400).send({ error: "Unknown currency" });
    if (!staticCache.country(body.countryId)) return reply.code(400).send({ error: "Unknown country" });
    const cityId = await ensureCity({
      countryId: body.countryId,
      name: body.cityName,
      lat: body.lat,
      lng: body.lng,
    });
    const depositBps = mode.code === "deposit" ? body.depositBps : null;
    const bookingFeeMinor = mode.code === "booking_fee" ? body.bookingFeeMinor : null;
    const before = await queryOne<{ is_published: number }>("SELECT is_published FROM spas WHERE id = ?", [spaId]);

    await execute(
      `UPDATE spas SET name=?, short_description=?, description=?, address_line=?, postal_code=?,
         country_id=?, state=?, city_name=?, city_id=?, lat=?, lng=?, phone=?, email=?, website=?,
         offers_online_consultation=?, online_consultation_url=?, shopify_collection_handle=?,
         payment_mode_id=?, deposit_bps=?, booking_fee_minor=?, currency_id=?, is_published=?,
         published_at=IF(? = 1 AND is_published = 0, UTC_TIMESTAMP(), published_at)
       WHERE id = ?`,
      [
        body.name, body.shortDescription, body.description, body.addressLine, body.postalCode,
        body.countryId, body.state.trim(), body.cityName.trim(), cityId,
        body.lat, body.lng, body.phone, body.email, body.website,
        body.offersOnlineConsultation ? 1 : 0, body.onlineConsultationUrl,
        body.shopifyCollectionHandle, mode.id, depositBps, bookingFeeMinor,
        currency.id, body.isPublished ? 1 : 0, body.isPublished ? 1 : 0, spaId,
      ]
    );
    await saveSpaStay(spaId, { ...body, dietaryCreatedBy: "store" });
    await replaceSpaAmenities(spaId, body.amenityIds);
    await saveSpaNameLists(spaId, { amenitiesOther: body.amenitiesOther });
    if (body.isPublished && !before?.is_published) {
      await notifySpaOwnerForPublish(spaId, true);
    }
    return { ok: true };
  });

  app.get("/vendor/spas/:id", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const spaId = Number((request.params as { id: string }).id);

    const spa = await queryOne<Record<string, unknown>>(
      `SELECT id, slug, name, clinic_code AS clinicCode, short_description AS shortDescription, description,
         address_line AS addressLine, postal_code AS postalCode, country_id AS countryId, state,
         city_name AS cityName, city_id AS cityId, lat, lng,
         phone, email, website,
         offers_online_consultation AS offersOnlineConsultation,
         online_consultation_url AS onlineConsultationUrl,
         shopify_collection_handle AS shopifyCollectionHandle,
         payment_mode_id AS paymentModeId, deposit_bps AS depositBps,
         booking_fee_minor AS bookingFeeMinor, currency_id AS currencyId, is_published AS isPublished,
         amenities_other AS amenitiesOther, treatment_names AS listedTreatmentNames
       FROM spas WHERE id = ? AND vendor_id = ?`,
      [spaId, vendor.id]
    );
    if (!spa) return reply.code(404).send({ error: "Clinic not found" });

    const treatments = await query<{
      id: number;
      categoryId: number;
      kind: string;
      name: string;
      description: string;
      durationMinutes: number | null;
      durationDays: number | null;
      retreatWeekdays: number | null;
      retreatCapacity: number | null;
      priceMinor: number;
      isActive: number;
    }>(
      `SELECT id, category_id AS categoryId, kind, name, description,
         duration_minutes AS durationMinutes, duration_days AS durationDays,
         retreat_weekdays AS retreatWeekdays, retreat_capacity AS retreatCapacity,
         price_minor AS priceMinor, is_active AS isActive
       FROM treatments WHERE spa_id = ? ORDER BY kind, name`,
      [spaId]
    );
    const treatmentIds = treatments.map((t) => t.id);
    const durationByTreatment = new Map(
      treatments.map((t) => [t.id, Number(t.durationDays ?? 1)])
    );
    const programRuns = await loadProgramRuns(treatmentIds, { durationByTreatment });
    const medicalConditions = await loadTreatmentConditions(treatmentIds);
    const hours = await query(
      `SELECT weekday, TIME_FORMAT(open_time,'%H:%i') AS openTime, TIME_FORMAT(close_time,'%H:%i') AS closeTime
       FROM spa_open_hours WHERE spa_id = ? ORDER BY weekday`,
      [spaId]
    );
    const photos = await query<{
      id: number;
      url: string;
      alt: string;
      sortOrder: number;
      categoryId: number | null;
      categoryName: string | null;
    }>(`${SPA_PHOTO_SELECT} WHERE p.spa_id = ? ORDER BY p.sort_order, p.id`, [spaId]);
    const stay = await loadSpaStay(spaId);
    const amenities = await amenityIdsBySpa([spaId]);
    return {
      ...spa,
      countryId: spa.countryId == null ? null : Number(spa.countryId),
      cityId: spa.cityId == null ? null : Number(spa.cityId),
      state: String(spa.state ?? ""),
      cityName:
        String(spa.cityName ?? "").trim() ||
        staticCache.city(Number(spa.cityId) || 0)?.name ||
        "",
      paymentModeCode: staticCache.paymentMode(Number(spa.paymentModeId))?.code,
      currencyCode: staticCache.currency(Number(spa.currencyId))?.code,
      isPublished: Boolean(spa.isPublished),
      offersOnlineConsultation: Boolean(spa.offersOnlineConsultation),
      onlineConsultationUrl: spa.onlineConsultationUrl ? String(spa.onlineConsultationUrl) : null,
      treatments: treatments.map((t) => ({
        ...t,
        categoryName: staticCache.treatmentCategoryName(t.categoryId),
        durationDays: t.durationDays == null ? null : Number(t.durationDays),
        retreatWeekdays: weekdaysFromMask(t.retreatWeekdays),
        retreatCapacity: t.retreatCapacity == null ? null : Number(t.retreatCapacity),
        programRuns: programRuns.get(t.id) ?? [],
        medicalConditions: medicalConditions.get(t.id) ?? [],
      })),
      openHours: hours,
      photos: photos.map(toPublicSpaPhoto),
      amenityIds: amenities.get(spaId) ?? [],
      amenitiesOther: decodeNameList(spa.amenitiesOther == null ? null : String(spa.amenitiesOther)),
      listedTreatmentNames: decodeNameList(
        spa.listedTreatmentNames == null ? null : String(spa.listedTreatmentNames)
      ),
      ...stay,
    };
  });

  app.put("/vendor/spas/:id/hours", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const spaId = Number((request.params as { id: string }).id);
    if (!(await assertSpaOwnership(spaId, vendor.id, reply))) return;

    const body = z
      .array(
        z.object({
          weekday: z.number().int().min(0).max(6),
          openTime: z.string().regex(/^\d{2}:\d{2}$/),
          closeTime: z.string().regex(/^\d{2}:\d{2}$/),
        })
      )
      .parse(request.body);

    await replaceSpaOpenHours(spaId, body);
    return { ok: true };
  });

  app.post("/vendor/spas/:id/photos", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const spaId = Number((request.params as { id: string }).id);
    if (!(await assertSpaOwnership(spaId, vendor.id, reply))) return;

    const contentType = String(request.headers["content-type"] ?? "");

    if (contentType.includes("multipart/form-data")) {
      const file = await request.file();
      if (!file) return reply.code(400).send({ error: "Choose an image file to upload" });
      const buffer = await file.toBuffer();
      const title = multipartField(file, ["title", "alt"]).slice(0, 200);
      const category = categoryIdFromMultipart(file);
      if (!category.ok) return reply.code(400).send({ error: "Unknown photo category" });
      try {
        const saved = await appendUploadedSpaPhoto(spaId, buffer, file.mimetype, title, category.id);
        return reply.code(201).send(saved);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode ?? 400;
        return reply.code(status).send({ error: (err as Error).message });
      }
    }

    const body = z
      .object({
        url: z.string().url(),
        title: z.string().max(200).optional(),
        alt: z.string().max(200).optional(),
        categoryId: z.number().int().positive().nullable().optional(),
      })
      .parse(request.body);
    const title = (body.title ?? body.alt ?? "").slice(0, 200);
    const categoryId =
      body.categoryId == null ? null : resolveActiveCategoryId(body.categoryId);
    if (body.categoryId != null && categoryId == null) {
      return reply.code(400).send({ error: "Unknown photo category" });
    }
    const max = await queryOne<{ m: number }>(
      "SELECT COALESCE(MAX(sort_order), -1) AS m FROM spa_photos WHERE spa_id = ?",
      [spaId]
    );
    const result = await execute(
      "INSERT INTO spa_photos (spa_id, url, alt, sort_order, category_id) VALUES (?,?,?,?,?)",
      [spaId, body.url, title, Number(max?.m ?? -1) + 1, categoryId]
    );
    return reply.code(201).send({
      id: result.insertId,
      url: body.url,
      title,
      alt: title,
      categoryId,
    });
  });

  app.patch("/vendor/photos/:photoId", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const photoId = Number((request.params as { photoId: string }).photoId);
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
    const row = await queryOne<{ spa_id: number }>(
      `SELECT p.spa_id FROM spa_photos p JOIN spas s ON s.id = p.spa_id
       WHERE p.id = ? AND s.vendor_id = ?`,
      [photoId, vendor.id]
    );
    if (!row) return reply.code(404).send({ error: "Photo not found" });
    if (body.title !== undefined) {
      await execute("UPDATE spa_photos SET alt = ? WHERE id = ? AND spa_id = ?", [
        body.title,
        photoId,
        row.spa_id,
      ]);
    }
    if (body.categoryId !== undefined) {
      await execute("UPDATE spa_photos SET category_id = ? WHERE id = ? AND spa_id = ?", [
        body.categoryId,
        photoId,
        row.spa_id,
      ]);
    }
    if (body.cover) {
      const ok = await setSpaPhotoCover(row.spa_id, photoId);
      if (!ok) return reply.code(404).send({ error: "Photo not found" });
    }
    return { ok: true, title: body.title };
  });

  app.delete("/vendor/photos/:photoId", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const photoId = Number((request.params as { photoId: string }).photoId);
    const row = await queryOne<{ url: string }>(
      `SELECT p.url FROM spa_photos p JOIN spas s ON s.id = p.spa_id
       WHERE p.id = ? AND s.vendor_id = ?`,
      [photoId, vendor.id]
    );
    if (!row) return reply.code(404).send({ error: "Photo not found" });
    await execute(
      `DELETE p FROM spa_photos p JOIN spas s ON s.id = p.spa_id
       WHERE p.id = ? AND s.vendor_id = ?`,
      [photoId, vendor.id]
    );
    await deleteLocalPhoto(row.url);
    return { ok: true };
  });

  // ---- Treatments ----

  const treatmentSchema = z.object({
    categoryId: z.number(),
    kind: z.enum(["session", "retreat", "program"]),
    name: z.string().min(3).max(160),
    description: z.string().default("").transform(normalizeTreatmentDescription),
    durationMinutes: z.number().int().min(15).max(480).nullable().default(null),
    durationDays: z.number().int().min(1).max(60).nullable().default(null),
    retreatWeekdays: z.array(z.number().int().min(0).max(6)).default([]),
    retreatCapacity: z.number().int().min(1).max(500).nullable().default(null),
    priceMinor: z.number().int().min(0),
    isActive: z.boolean().default(true),
    medicalConditions: z.array(z.string()).default([]),
  });

  function treatmentColumns(body: z.infer<typeof treatmentSchema>) {
    const durationMinutes = body.kind === "session" ? body.durationMinutes : null;
    const durationDays = body.kind === "session" ? null : body.durationDays;
    const retreatWeekdays = body.kind === "retreat" ? maskFromWeekdays(body.retreatWeekdays) : null;
    const retreatCapacity = body.kind === "retreat" ? body.retreatCapacity : null;
    return { durationMinutes, durationDays, retreatWeekdays, retreatCapacity };
  }

  function treatmentSaveError(body: z.infer<typeof treatmentSchema>): string | null {
    if (body.kind === "session" && !body.durationMinutes) {
      return "Enter a duration of at least 15 minutes.";
    }
    if ((body.kind === "retreat" || body.kind === "program") && !body.durationDays) {
      return "Enter a duration in days.";
    }
    if (body.kind === "retreat" && body.retreatWeekdays.length === 0) {
      return "Choose at least one weekday guests can start on.";
    }
    if (body.kind === "retreat" && !body.retreatCapacity) {
      return "Enter how many people can start each day.";
    }
    return null;
  }

  app.post("/vendor/spas/:id/treatments", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const spaId = Number((request.params as { id: string }).id);
    if (!(await assertSpaOwnership(spaId, vendor.id, reply))) return;

    const body = treatmentSchema.parse(request.body);
    if (!staticCache.treatmentCategory(body.categoryId)) {
      return reply.code(400).send({ error: "Unknown treatment category" });
    }
    const invalid = treatmentSaveError(body);
    if (invalid) return reply.code(400).send({ error: invalid });
    const cols = treatmentColumns(body);
    const result = await execute(
      `INSERT INTO treatments (spa_id, category_id, kind, name, description, duration_minutes, duration_days,
         retreat_weekdays, retreat_capacity, price_minor, is_active)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        spaId, body.categoryId, body.kind, body.name, body.description,
        cols.durationMinutes, cols.durationDays, cols.retreatWeekdays, cols.retreatCapacity,
        body.priceMinor, body.isActive ? 1 : 0,
      ]
    );
    const conditionError = await replaceTreatmentConditions(result.insertId, body.medicalConditions);
    if (conditionError) return reply.code(400).send({ error: conditionError });
    return reply.code(201).send({ id: result.insertId });
  });

  app.put("/vendor/treatments/:id", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);
    const body = treatmentSchema.parse(request.body);
    if (!staticCache.treatmentCategory(body.categoryId)) {
      return reply.code(400).send({ error: "Unknown treatment category" });
    }
    const invalid = treatmentSaveError(body);
    if (invalid) return reply.code(400).send({ error: invalid });
    const cols = treatmentColumns(body);

    const result = await execute(
      `UPDATE treatments t JOIN spas s ON s.id = t.spa_id
       SET t.category_id=?, t.kind=?, t.name=?, t.description=?, t.duration_minutes=?,
           t.duration_days=?, t.retreat_weekdays=?, t.retreat_capacity=?, t.price_minor=?, t.is_active=?
       WHERE t.id = ? AND s.vendor_id = ?`,
      [
        body.categoryId, body.kind, body.name, body.description, cols.durationMinutes,
        cols.durationDays, cols.retreatWeekdays, cols.retreatCapacity,
        body.priceMinor, body.isActive ? 1 : 0, treatmentId, vendor.id,
      ]
    );
    if (result.affectedRows === 0) {
      const owned = await queryOne<{ id: number }>(
        "SELECT t.id FROM treatments t JOIN spas s ON s.id = t.spa_id WHERE t.id = ? AND s.vendor_id = ?",
        [treatmentId, vendor.id]
      );
      if (!owned) return reply.code(404).send({ error: "Treatment not found" });
    }
    const conditionError = await replaceTreatmentConditions(treatmentId, body.medicalConditions);
    if (conditionError) return reply.code(400).send({ error: conditionError });
    return { ok: true };
  });

  app.delete("/vendor/treatments/:id", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);

    const owned = await queryOne<{ id: number }>(
      "SELECT t.id FROM treatments t JOIN spas s ON s.id = t.spa_id WHERE t.id = ? AND s.vendor_id = ?",
      [treatmentId, vendor.id]
    );
    if (!owned) return reply.code(404).send({ error: "Treatment not found" });

    const booked = await queryOne<{ n: number }>(
      "SELECT COUNT(*) AS n FROM bookings WHERE treatment_id = ?",
      [treatmentId]
    );
    if (Number(booked?.n ?? 0) > 0) {
      return reply.code(409).send({
        error:
          "This treatment has bookings, so it cannot be deleted. Uncheck Active to hide it from guests.",
      });
    }

    await execute("DELETE FROM treatments WHERE id = ?", [treatmentId]);
    return { ok: true };
  });

  async function ownedTreatment(
    treatmentId: number,
    vendorId: number
  ): Promise<{ id: number; kind: string; durationDays: number | null } | null> {
    return queryOne(
      `SELECT t.id, t.kind, t.duration_days AS durationDays
       FROM treatments t JOIN spas s ON s.id = t.spa_id
       WHERE t.id = ? AND s.vendor_id = ?`,
      [treatmentId, vendorId]
    );
  }

  app.post("/vendor/treatments/:id/program-runs", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);
    const owned = await ownedTreatment(treatmentId, vendor.id);
    if (!owned) return reply.code(404).send({ error: "Treatment not found" });
    if (owned.kind !== "program") {
      return reply.code(400).send({ error: "Start dates can only be added to special programs" });
    }

    const body = z
      .object({ startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
      .parse(request.body);
    await execute(
      "INSERT INTO program_runs (treatment_id, start_date) VALUES (?,?) ON DUPLICATE KEY UPDATE start_date = VALUES(start_date)",
      [treatmentId, body.startDate]
    );
    const run = await queryOne<{ id: number; startDate: string }>(
      `SELECT id, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate
       FROM program_runs WHERE treatment_id = ? AND start_date = ?`,
      [treatmentId, body.startDate]
    );
    return reply.code(201).send({
      ...run,
      treatmentId,
      endDate: addIsoDays(body.startDate, Math.max(1, Number(owned.durationDays ?? 1)) - 1),
      batches: [],
    });
  });

  app.delete("/vendor/treatments/:id/program-runs/:runId", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);
    const runId = Number((request.params as { runId: string }).runId);
    const owned = await ownedTreatment(treatmentId, vendor.id);
    if (!owned) return reply.code(404).send({ error: "Treatment not found" });

    const run = await queryOne<{ id: number; start_date: string }>(
      "SELECT id, start_date FROM program_runs WHERE id = ? AND treatment_id = ?",
      [runId, treatmentId]
    );
    if (!run) return reply.code(404).send({ error: "Start date not found" });

    const cancelled = staticCache.bookingStatusByCode("cancelled")?.id;
    const booked = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM bookings b
       JOIN program_batches pb ON pb.id = b.program_batch_id
       WHERE pb.run_id = ? AND b.status_id != ?`,
      [runId, cancelled ?? 0]
    );
    if (Number(booked?.n ?? 0) > 0) {
      return reply.code(409).send({
        error: "Guests have already booked this start date, so it cannot be removed.",
      });
    }

    await execute("DELETE FROM program_runs WHERE id = ?", [runId]);
    return { ok: true };
  });

  app.post("/vendor/treatments/:id/program-runs/:runId/batches", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);
    const runId = Number((request.params as { runId: string }).runId);
    const owned = await ownedTreatment(treatmentId, vendor.id);
    if (!owned) return reply.code(404).send({ error: "Treatment not found" });
    if (owned.kind !== "program") {
      return reply.code(400).send({ error: "Time batches can only be added to special programs" });
    }

    const run = await queryOne<{ id: number }>(
      "SELECT id FROM program_runs WHERE id = ? AND treatment_id = ?",
      [runId, treatmentId]
    );
    if (!run) return reply.code(404).send({ error: "Start date not found" });

    const body = z
      .object({
        label: z.string().max(80).default(""),
        startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
        endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
        capacity: z.number().int().min(1).max(500),
      })
      .parse(request.body);
    const startTime = padTime(body.startTime);
    const endTime = padTime(body.endTime);
    if (endTime <= startTime) {
      return reply.code(400).send({ error: "The batch must end after it starts." });
    }

    const result = await execute(
      `INSERT INTO program_batches (run_id, label, start_time, end_time, capacity)
       VALUES (?,?,?,?,?)`,
      [runId, body.label.trim(), startTime, endTime, body.capacity]
    );
    return reply.code(201).send({
      id: result.insertId,
      label: body.label.trim(),
      startTime: body.startTime.slice(0, 5),
      endTime: body.endTime.slice(0, 5),
      capacity: body.capacity,
      bookedCount: 0,
    });
  });

  app.delete("/vendor/treatments/:id/program-batches/:batchId", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const treatmentId = Number((request.params as { id: string }).id);
    const batchId = Number((request.params as { batchId: string }).batchId);
    const owned = await ownedTreatment(treatmentId, vendor.id);
    if (!owned) return reply.code(404).send({ error: "Treatment not found" });

    const batch = await queryOne<{ id: number }>(
      `SELECT pb.id FROM program_batches pb
       JOIN program_runs r ON r.id = pb.run_id
       WHERE pb.id = ? AND r.treatment_id = ?`,
      [batchId, treatmentId]
    );
    if (!batch) return reply.code(404).send({ error: "Time batch not found" });

    const cancelled = staticCache.bookingStatusByCode("cancelled")?.id;
    const booked = await queryOne<{ n: number }>(
      `SELECT COUNT(*) AS n FROM bookings WHERE program_batch_id = ? AND status_id != ?`,
      [batchId, cancelled ?? 0]
    );
    if (Number(booked?.n ?? 0) > 0) {
      return reply.code(409).send({
        error: "Guests have already booked this time batch, so it cannot be removed.",
      });
    }

    await execute("DELETE FROM program_batches WHERE id = ?", [batchId]);
    return { ok: true };
  });

  // ---- Bookings ----

  app.get("/vendor/bookings", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const params = z
      .object({
        spaId: z.coerce.number().int().positive().optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        treatmentIds: z.string().optional(),
        categoryIds: z.string().optional(),
        guestName: z.string().max(120).optional(),
        bookingRef: z.string().max(32).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(request.query);

    const pageSize = 10;
    const categoryIds = (params.categoryIds || params.treatmentIds || "")
      .split(",")
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0);

    let spa: { id: number; name: string; cityName: string; clinicCode: string } | null = null;
    if (params.spaId) {
      const row = await queryOne<{
        id: number;
        name: string;
        city_id: number | null;
        city_name: string;
        clinic_code: string;
      }>(
        "SELECT id, name, city_id, city_name, clinic_code FROM spas WHERE id = ? AND vendor_id = ?",
        [params.spaId, vendor.id]
      );
      if (!row) return reply.code(404).send({ error: "Clinic not found" });
      spa = {
        id: row.id,
        name: row.name,
        cityName: row.city_name || staticCache.city(row.city_id ?? 0)?.name || "",
        clinicCode: row.clinic_code,
      };
    }

    const where = ["s.vendor_id = ?"];
    const values: unknown[] = [vendor.id];
    if (params.spaId) {
      where.push("b.spa_id = ?");
      values.push(params.spaId);
    }
    if (params.from) {
      where.push("DATE(b.starts_at) >= ?");
      values.push(params.from);
    }
    if (params.to) {
      where.push("DATE(b.starts_at) <= ?");
      values.push(params.to);
    }
    if (params.guestName?.trim()) {
      where.push("u.name LIKE ?");
      values.push(`%${params.guestName.trim()}%`);
    }
    const ref = parseBookingRefInput(params.bookingRef ?? "", spa?.clinicCode);
    if (ref.remainder) {
      const parts: string[] = [];
      if (ref.full) {
        parts.push("b.code = ?");
        values.push(ref.full);
      }
      if (ref.suffix) {
        parts.push("SUBSTRING_INDEX(b.code, '-', -1) = ?");
        values.push(ref.suffix);
      }
      if (spa?.clinicCode && ref.remainder) {
        parts.push("b.code LIKE ?");
        values.push(`${spa.clinicCode}-${ref.remainder}%`);
      }
      if (!spa?.clinicCode && ref.remainder) {
        parts.push("b.code LIKE ?");
        values.push(`%${ref.remainder}%`);
      }
      if (parts.length) where.push(`(${parts.join(" OR ")})`);
    }
    if (categoryIds.length > 0) {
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
    const total = Number(totalRow?.n ?? 0);
    const offset = (params.page - 1) * pageSize;

    const rows = await query<Parameters<typeof toBooking>[0] & { guest_name: string; guest_email: string }>(
      `SELECT b.id, b.code, b.spa_id, s.name AS spa_name, s.slug AS spa_slug,
         b.treatment_id, t.name AS treatment_name, t.kind AS treatment_kind,
         t.category_id AS treatment_category_id,
         b.status_id, b.payment_mode_id, b.starts_at, b.ends_at, b.party_size,
         b.total_minor, b.paid_minor, b.currency_id, b.created_at,
         u.name AS guest_name, u.email AS guest_email
       FROM bookings b
       JOIN spas s ON s.id = b.spa_id
       JOIN treatments t ON t.id = b.treatment_id
       JOIN users u ON u.id = b.user_id
       WHERE ${whereSql}
       ORDER BY b.starts_at DESC
       LIMIT ${pageSize} OFFSET ${offset}`,
      values
    );

    const categories = staticCache.treatmentCategories.map((c) => ({ id: c.id, name: c.name }));

    return {
      spa,
      categories,
      items: rows.map((r) => ({ ...toBooking(r), guestName: r.guest_name, guestEmail: r.guest_email })),
      page: params.page,
      pageSize,
      total,
    };
  });

  app.patch("/vendor/bookings/:id/status", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const bookingId = Number((request.params as { id: string }).id);
    const body = z
      .object({ status: z.enum(["confirmed", "cancelled", "completed", "no_show"]) })
      .parse(request.body);

    const statusId = staticCache.bookingStatusByCode(body.status)!.id;
    const result = await execute(
      `UPDATE bookings b JOIN spas s ON s.id = b.spa_id
       SET b.status_id = ? WHERE b.id = ? AND s.vendor_id = ?`,
      [statusId, bookingId, vendor.id]
    );
    if (result.affectedRows === 0) return reply.code(404).send({ error: "Booking not found" });
    return { ok: true };
  });

  // ---- Reviews needing a reply ----

  app.get("/vendor/reviews", async (request, reply) => {
    const vendor = await requireVendor(request, reply);
    if (!vendor) return;
    const rows = await query<Parameters<typeof toReview>[0] & { spa_name: string; spa_slug: string }>(
      `SELECT rv.id, rv.spa_id, rv.rating,
         rv.rating_treatments, rv.rating_practitioners, rv.rating_staff, rv.rating_food, rv.rating_accommodations,
         rv.rating_cleanliness, rv.rating_location, rv.rating_transport, rv.rating_communication, rv.rating_value,
         rv.recommends, rv.title, rv.body, rv.visited_on, rv.created_at, rv.edited_at,
         u.id AS user_id, u.username, u.name AS user_name, u.avatar_url, u.bio AS user_bio,
         u.created_at AS user_created_at,
         rr.id AS response_id, rr.body AS response_body, rr.created_at AS response_created_at,
         rr.updated_at AS response_updated_at,
         s.name AS responder_name, s.name AS spa_name, s.slug AS spa_slug
       FROM reviews rv
       JOIN spas s ON s.id = rv.spa_id
       JOIN users u ON u.id = rv.user_id
       LEFT JOIN review_responses rr ON rr.review_id = rv.id
       WHERE s.vendor_id = ? AND rv.status = 'published' ORDER BY rv.created_at DESC LIMIT 100`,
      [vendor.id]
    );
    const photos = await photosByReview(rows.map((r) => r.id));
    const flagged = await openFlaggedPhotoIds([...photos.values()].flat().map((p) => p.id));
    return rows.map((r) => ({
      ...toReview(r, withFlaggedPhotos(photos.get(r.id) ?? [], flagged)),
      spaName: r.spa_name,
      spaSlug: r.spa_slug,
    }));
  });
}
