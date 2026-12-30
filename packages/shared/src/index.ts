// Shared types between the Fastify API (apps/api) and the Next.js web app (apps/web).

export * from "./reviews.js";
import type { ReviewAspectId } from "./reviews.js";

// ---------- Static lookup tables (cached in memory by the API at startup) ----------

export interface Country {
  id: number;
  iso2: string;
  name: string;
}

export interface City {
  id: number;
  countryId: number;
  name: string;
  lat: number;
  lng: number;
  photoUrl: string | null;
  coverPhotoUrl: string | null;
  showOnHome: boolean;
  spaCount: number;
  publishedSpaCount: number;
}

export interface Amenity {
  id: number;
  name: string;
  icon: string;
}

export interface NamedLookup {
  id: number;
  name: string;
}

export type OnRequestFlag = "on_request" | "not_available";

export interface TreatmentCategory {
  id: number;
  slug: string;
  name: string;
}

export interface MedicalConditionCategory {
  id: number;
  name: string;
  sortOrder: number;
}

export interface MedicalCondition {
  id: number;
  categoryId: number;
  name: string;
}

export type PaymentModeCode = "full_prepay" | "deposit" | "booking_fee" | "pay_at_spa";

export interface PaymentMode {
  id: number;
  code: PaymentModeCode;
  name: string;
  description: string;
  requiresOnlinePayment: boolean;
}

export type BookingStatusCode =
  | "pending_payment"
  | "confirmed"
  | "cancelled"
  | "completed"
  | "no_show";

export interface BookingStatus {
  id: number;
  code: BookingStatusCode;
  name: string;
}

export interface Currency {
  id: number;
  code: string;
  symbol: string;
}

/** Stored as `traveler` in the database; shown as “Visitor” in the product. */
export type RoleCode = "traveler" | "vendor" | "admin";

export type VendorStatus = "pending" | "approved" | "suspended";

export interface Role {
  id: number;
  code: RoleCode;
}

export interface StaticMeta {
  countries: Country[];
  cities: City[];
  amenities: Amenity[];
  treatmentCategories: TreatmentCategory[];
  paymentModes: PaymentMode[];
  bookingStatuses: BookingStatus[];
  currencies: Currency[];
  roles: Role[];
  languages: NamedLookup[];
  dietaryOptions: NamedLookup[];
  accommodationTypes: NamedLookup[];
  photoCategories: NamedLookup[];
  medicalConditionCategories: MedicalConditionCategory[];
  medicalConditions: MedicalCondition[];
  turnstileSiteKey?: string | null;
}

/** Public contact details and platform labels from `site_settings`, cached in API memory. */
export interface SiteSettings {
  contactEmail: string | null;
  contactPhone: string | null;
  /** Name shown when an admin posts on listing Q&A. Falls back to AyurvedaAdvisor. */
  adminDisplayName: string | null;
}

// ---------- Core entities ----------

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export interface PublicUser {
  id: number;
  username: string;
  name: string;
  avatarUrl: string | null;
  bio: string | null;
  createdAt: string;
  /** Present only when the requester is viewing their own profile. */
  email?: string;
}

export type TreatmentKind = "session" | "retreat" | "program";

export interface Treatment {
  id: number;
  spaId: number;
  categoryId: number;
  categoryName: string;
  kind: TreatmentKind;
  name: string;
  description: string;
  durationMinutes: number | null; // sessions
  durationDays: number | null; // retreats and special programs
  retreatWeekdays: number[]; // 0=Sunday … 6=Saturday; retreats only
  retreatCapacity: number | null; // people starting that weekday
  priceMinor: number;
  isActive: boolean;
  medicalConditions: string[];
}

/** Trim edges and collapse consecutive blank lines to a single paragraph break. */
export function normalizeTreatmentDescription(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function treatmentDescriptionParagraphs(text: string): string[] {
  const normalized = normalizeTreatmentDescription(text);
  if (!normalized) return [];
  return normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export interface SpaPhoto {
  id: number;
  url: string;
  /** Short caption shown on the listing gallery. Stored as text, not a file blob. */
  title: string;
  alt: string;
  sortOrder: number;
  categoryId: number | null;
  categoryName: string | null;
}

export type ListingPhotoSource = "management" | "traveller";

export interface ListingPhoto {
  key: string;
  photoId: number;
  source: ListingPhotoSource;
  url: string;
  caption: string;
  categoryId: number | null;
  categoryName: string | null;
  postedAt: string | null;
  authorName: string | null;
  reviewId: number | null;
}

export interface ListingPhotoCounts {
  all: number;
  management: number;
  travellers: number;
  other: number;
  categories: Array<{ id: number; name: string; count: number }>;
}

export interface ListingPhotoPage {
  items: ListingPhoto[];
  page: number;
  pageSize: number;
  total: number;
  counts: ListingPhotoCounts;
  canFlag: boolean;
  canModerate: boolean;
  flaggedPhotoIds: number[];
}

export interface SpaSummary {
  id: number;
  slug: string;
  name: string;
  shortDescription: string;
  cityId: number | null;
  cityName: string;
  state: string;
  countryName: string;
  addressLine: string;
  postalCode: string;
  lat: number | null;
  lng: number | null;
  coverPhotoUrl: string | null;
  ratingAvg: number;
  ratingCount: number;
  priceFromMinor: number | null;
  currencyCode: string;
  paymentModeCode: PaymentModeCode;
  amenityIds: number[];
  featured?: boolean;
}

export interface FeaturedSpaSummary extends SpaSummary {
  tags: string[];
  treatmentNames: string[];
}

export interface SpaDetail extends SpaSummary {
  vendorId: number | null;
  isUnclaimed: boolean;
  description: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  offersOnlineConsultation: boolean;
  onlineConsultationUrl: string | null;
  shopifyCollectionHandle: string | null;
  depositBps: number | null;
  bookingFeeMinor: number | null;
  photos: SpaPhoto[];
  treatments: Treatment[];
  openHours: OpenHours[];
  languages: NamedLookup[];
  dietaryOptions: NamedLookup[];
  airportPickup: OnRequestFlag | null;
  accommodationTypes: NamedLookup[];
  accommodationOther: string | null;
  accessibility: string | null;
  familyAccommodation: OnRequestFlag | null;
  amenitiesOther: string[];
  listedTreatmentNames: string[];
}

export interface OpenHours {
  weekday: number; // 0 = Sunday ... 6 = Saturday
  openTime: string; // "09:00"
  closeTime: string; // "18:00"
}

export interface ReviewPhoto {
  id: number;
  url: string;
  alt: string;
  sortOrder: number;
  flagged?: boolean;
}

export interface Review {
  id: number;
  spaId: number;
  rating: number;
  title: string;
  body: string;
  visitedOn: string | null;
  recommends: boolean | null;
  aspects: Record<ReviewAspectId, number | null>;
  photos: ReviewPhoto[];
  createdAt: string;
  editedAt: string | null;
  user: PublicUser;
  response: ReviewResponse | null;
}

export interface ReviewSummary {
  ratingAvg: number;
  ratingCount: number;
  recommendPercent: number | null;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  aspectAvgs: Record<ReviewAspectId, number | null>;
}

export interface ReviewListResponse {
  items: Review[];
  page: number;
  pageSize: number;
  total: number;
  summary: ReviewSummary;
  canRespond?: boolean;
}

export interface ReviewResponse {
  id: number;
  body: string;
  createdAt: string;
  updatedAt: string | null;
  responderName: string;
}

export interface Question {
  id: number;
  spaId: number;
  body: string;
  createdAt: string;
  user: PublicUser;
  answerCount: number;
  answers: Answer[];
}

export interface Answer {
  id: number;
  body: string;
  isVendor: boolean;
  isAdmin: boolean;
  createdAt: string;
  user: PublicUser;
  parentAnswerId: number | null;
  replies: Answer[];
}

export interface AvailabilitySlot {
  startsAt: string; // ISO datetime
  endsAt: string;
}

export interface RetreatAvailability {
  weekdays: number[];
  capacity: number;
  durationDays: number;
  remainingByDate: Record<string, number>;
}

export interface ProgramBatch {
  id: number;
  label: string;
  startTime: string; // HH:mm
  endTime: string;
  capacity: number;
  bookedCount: number;
}

export interface ProgramRun {
  id: number;
  treatmentId: number;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  batches: ProgramBatch[];
}

export interface Booking {
  id: number;
  code: string;
  spaId: number;
  spaName: string;
  spaSlug: string;
  treatmentId: number;
  treatmentName: string;
  treatmentCategoryName: string;
  treatmentKind: TreatmentKind;
  statusCode: BookingStatusCode;
  paymentModeCode: PaymentModeCode;
  startsAt: string;
  endsAt: string;
  partySize: number;
  totalMinor: number;
  paidMinor: number;
  currencyCode: string;
  createdAt: string;
}

export interface CreateBookingResponse {
  booking: Booking;
  /** Present when an online payment is required (full_prepay, deposit, booking_fee). */
  stripeClientSecret: string | null;
  /** Amount being charged now, in minor units. */
  payNowMinor: number;
}

// ---------- API helper types ----------

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SearchFilters {
  q?: string;
  cityId?: number;
  countryId?: number;
  categoryId?: number;
  amenityIds?: number[];
  ratingMin?: number;
  paymentMode?: PaymentModeCode;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  sort?: "rating" | "price_asc" | "price_desc" | "distance";
  page?: number;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  username: string;
  role: RoleCode;
  avatarUrl: string | null;
}

/** Prefix https:// when the user omitted a scheme; do not duplicate http(s)://. Empty → null. */
export function normalizeHttpUrl(value: string | null | undefined): string | null {
  let raw = String(value ?? "").trim();
  if (!raw) return null;
  raw = raw.replace(/^(?:https?:\/\/)+/i, (match) => match.match(/^https?:\/\//i)?.[0] ?? "https://");
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith("//")) return `https:${raw}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  return `https://${raw}`;
}

export function isHttpUrl(value: string | null | undefined): boolean {
  const href = normalizeHttpUrl(value);
  if (!href) return false;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
