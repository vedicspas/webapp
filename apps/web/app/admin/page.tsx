"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { ReviewPhoto, VendorStatus } from "@vedic/shared";
import { useApi } from "@/lib/useApi";
import { money, shortDate } from "@/lib/format";
import { RatingStars } from "@/components/RatingStars";
import { toast } from "@/stores/toastStore";
import { PaginationBar } from "@/components/PaginationBar";
import { TreatmentCaption } from "@/components/TreatmentCaption";
import { InquiryTable, type AdminInquiry } from "@/components/admin/InquiryTable";
import { DateField } from "@/components/DateField";
import { FeaturedClinicModal, type FeaturedClinicTarget } from "@/components/admin/FeaturedClinicModal";
import {
  AdminClinicRow,
  LISTING_ORIGIN_LABEL,
  VENDOR_STATUS_BADGE,
  type AdminSpa,
} from "@/components/admin/AdminClinicRow";
import { useBodyScrollLock } from "@/lib/useBodyScrollLock";
import { ReviewPhotos } from "@/components/spa/ReviewPhotos";

interface Stats {
  users: number;
  vendorsPending: number;
  vendorsApproved: number;
  vendorsSuspended: number;
  spasPublished: number;
  spasTotal: number;
  bookings: number;
  grossBookingMinor: number;
  platformFeesMinor: number;
  reviews: number;
  contactUnread: number;
  claimsPending: number;
  inquiries: number;
  dietaryPending: number;
  photoFlagsOpen: number;
}

interface AdminVendor {
  id: number;
  businessName: string;
  status: VendorStatus;
  stripeOnboarded: number;
  createdAt: string;
  ownerName: string;
  ownerEmail: string;
  spaCount: number;
  publishedCount: number;
}


interface AdminReview {
  id: number;
  rating: number;
  title: string;
  body: string;
  status: "published" | "hidden";
  createdAt: string;
  moderatedAt: string | null;
  moderationReason: string | null;
  authorName: string;
  authorEmail: string;
  spaName: string;
  spaSlug: string;
  clinicCode: string;
  photos: ReviewPhoto[];
}

interface AdminBooking {
  id: number;
  code: string;
  startsAt: string;
  partySize: number;
  totalMinor: number;
  paidMinor: number;
  platformFeeMinor: number;
  statusCode: string;
  paymentModeCode: string;
  spaName: string;
  clinicCode: string;
  treatmentName: string;
  treatmentCategoryName: string;
  guestName: string;
}

interface AdminContactMessage {
  id: number;
  name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

interface CategoryOption {
  id: number;
  name: string;
}

interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  categories?: CategoryOption[];
}

type Tab = "vendors" | "spas" | "reviews" | "bookings" | "messages";
type ListingStatus = "all" | "unclaimed" | "published" | "waiting";
type ListingOrigin = "all" | AdminSpa["origin"];

const LISTING_STATUS_FILTERS: Array<{ id: ListingStatus; label: string }> = [
  { id: "all", label: "All" },
  { id: "unclaimed", label: "Unclaimed" },
  { id: "published", label: "Published" },
  { id: "waiting", label: "Waiting for approval" },
];


const input = "mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm";
const label = "block text-sm font-medium";

function CategoryChips({
  categories,
  selected,
  onChange,
}: {
  categories: CategoryOption[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">Treatment category</legend>
      <div className="mt-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
        {categories.map((t) => {
          const on = selected.includes(t.id);
          return (
            <label
              key={t.id}
              className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                on ? "border-veda-700 bg-veda-700 text-white" : "border-veda-200 hover:bg-veda-50"
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={() => onChange(on ? selected.filter((id) => id !== t.id) : [...selected, t.id])}
              />
              {t.name}
            </label>
          );
        })}
        {categories.length === 0 ? <span className="text-sm text-foreground/50">No categories yet.</span> : null}
      </div>
    </fieldset>
  );
}

export default function AdminPage() {
  const { data: session, status: authStatus } = useSession();
  const { call, token } = useApi();
  const [tab, setTab] = useState<Tab>("vendors");
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [vendorName, setVendorName] = useState("");
  const [vendorEmail, setVendorEmail] = useState("");
  const [vendorFrom, setVendorFrom] = useState("");
  const [vendorTo, setVendorTo] = useState("");

  const [clinicName, setClinicName] = useState("");
  const [clinicId, setClinicId] = useState("");
  const [vendorFilterName, setVendorFilterName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [categoryIds, setCategoryIds] = useState<number[]>([]);
  const [featuredOnly, setFeaturedOnly] = useState(false);
  const [listingStatus, setListingStatus] = useState<ListingStatus>("all");
  const [listingOrigin, setListingOrigin] = useState<ListingOrigin>("all");
  const [appliedClinic, setAppliedClinic] = useState({
    clinicName: "",
    clinicId: "",
    vendorName: "",
    from: "",
    to: "",
    categoryIds: [] as number[],
    featuredOnly: false,
    listingStatus: "all" as ListingStatus,
    listingOrigin: "all" as ListingOrigin,
  });
  const [featuredSpa, setFeaturedSpa] = useState<FeaturedClinicTarget | null>(null);
  const [appliedVendor, setAppliedVendor] = useState({ name: "", email: "", from: "", to: "" });
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [appliedContact, setAppliedContact] = useState({ name: "", email: "" });
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [messages, setMessages] = useState<Paged<AdminContactMessage> | null>(null);

  const [vendors, setVendors] = useState<Paged<AdminVendor> | null>(null);
  const [spas, setSpas] = useState<Paged<AdminSpa> | null>(null);
  const [reviews, setReviews] = useState<Paged<AdminReview> | null>(null);
  const [bookings, setBookings] = useState<Paged<AdminBooking> | null>(null);
  const [inquiryPopup, setInquiryPopup] = useState<{ spaId: number; spaName: string } | null>(null);
  const [inquiryItems, setInquiryItems] = useState<AdminInquiry[] | null>(null);
  const [inquiryError, setInquiryError] = useState<string | null>(null);
  const [vendorClinics, setVendorClinics] = useState<AdminVendor | null>(null);
  const [vendorClinicsPage, setVendorClinicsPage] = useState(1);
  const [vendorClinicsPageSize, setVendorClinicsPageSize] = useState(10);
  const [vendorClinicsData, setVendorClinicsData] = useState<Paged<AdminSpa> | null>(null);
  const [vendorClinicsError, setVendorClinicsError] = useState<string | null>(null);

  const isAdmin = session?.appUser?.role === "admin";

  const clinicQs = useMemo(() => {
    const q = new URLSearchParams();
    if (appliedClinic.clinicName.trim()) q.set("clinicName", appliedClinic.clinicName.trim());
    if (appliedClinic.clinicId.trim()) q.set("clinicId", appliedClinic.clinicId.trim());
    if (appliedClinic.vendorName.trim()) q.set("vendorName", appliedClinic.vendorName.trim());
    if (appliedClinic.from) q.set("from", appliedClinic.from);
    if (appliedClinic.to) q.set("to", appliedClinic.to);
    if (appliedClinic.categoryIds.length) q.set("categoryIds", appliedClinic.categoryIds.join(","));
    if (appliedClinic.featuredOnly) q.set("featured", "1");
    if (appliedClinic.listingStatus && appliedClinic.listingStatus !== "all") {
      q.set("status", appliedClinic.listingStatus);
    }
    if (appliedClinic.listingOrigin && appliedClinic.listingOrigin !== "all") {
      q.set("origin", appliedClinic.listingOrigin);
    }
    q.set("page", String(page));
    q.set("pageSize", String(pageSize));
    return q.toString();
  }, [appliedClinic, page, pageSize]);

  const vendorQs = useMemo(() => {
    const q = new URLSearchParams();
    if (appliedVendor.name.trim()) q.set("name", appliedVendor.name.trim());
    if (appliedVendor.email.trim()) q.set("email", appliedVendor.email.trim());
    if (appliedVendor.from) q.set("from", appliedVendor.from);
    if (appliedVendor.to) q.set("to", appliedVendor.to);
    q.set("page", String(page));
    q.set("pageSize", String(pageSize));
    return q.toString();
  }, [appliedVendor, page, pageSize]);

  const contactQs = useMemo(() => {
    const q = new URLSearchParams();
    if (appliedContact.name.trim()) q.set("name", appliedContact.name.trim());
    if (appliedContact.email.trim()) q.set("email", appliedContact.email.trim());
    q.set("page", String(page));
    q.set("pageSize", String(pageSize));
    return q.toString();
  }, [appliedContact, page, pageSize]);

  const loadStats = useCallback(async () => {
    const s = await call<Stats>("/admin/stats");
    setStats(s);
  }, [call]);

  const loadTab = useCallback(async () => {
    try {
      if (tab === "vendors") {
        setVendors(await call<Paged<AdminVendor>>(`/admin/vendors?${vendorQs}`));
      } else if (tab === "spas") {
        const data = await call<Paged<AdminSpa>>(`/admin/spas?${clinicQs}`);
        setSpas(data);
        setCategories(data.categories ?? []);
      } else if (tab === "reviews") {
        const data = await call<Paged<AdminReview>>(`/admin/reviews?${clinicQs}`);
        setReviews(data);
        setCategories(data.categories ?? []);
      } else if (tab === "messages") {
        setMessages(await call<Paged<AdminContactMessage>>(`/admin/contact-messages?${contactQs}`));
      } else {
        const data = await call<Paged<AdminBooking>>(`/admin/bookings?${clinicQs}`);
        setBookings(data);
        setCategories(data.categories ?? []);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data");
    }
  }, [call, tab, vendorQs, clinicQs, contactQs]);

  useEffect(() => {
    if (token && isAdmin) loadStats().catch(() => {});
  }, [token, isAdmin, loadStats]);

  useEffect(() => {
    if (token && isAdmin) loadTab();
  }, [token, isAdmin, loadTab]);

  useBodyScrollLock(Boolean(vendorClinics) || Boolean(inquiryPopup));

  useEffect(() => {
    if (!vendorClinics) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (inquiryPopup || featuredSpa) return;
      setVendorClinics(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [vendorClinics, inquiryPopup, featuredSpa]);

  useEffect(() => {
    if (!inquiryPopup) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setInquiryPopup(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [inquiryPopup]);

  function switchTab(next: Tab) {
    setTab(next);
    setPage(1);
    if (next === "messages" && ![10, 20, 30].includes(pageSize)) setPageSize(10);
  }

  async function setVendorStatus(id: number, status: VendorStatus) {
    try {
      await call(`/admin/vendors/${id}/status`, { method: "PATCH", body: { status } });
      toast("Vendor status saved.");
      loadStats();
      loadTab();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Update failed", "error");
    }
  }

  const loadVendorClinics = useCallback(
    async (vendor: AdminVendor, nextPage = 1, nextPageSize?: number) => {
      const pageSizeToUse = nextPageSize ?? vendorClinicsPageSize;
      setVendorClinicsError(null);
      try {
        const data = await call<Paged<AdminSpa>>(
          `/admin/spas?vendorId=${vendor.id}&page=${nextPage}&pageSize=${pageSizeToUse}`
        );
        setVendorClinicsData(data);
        setVendorClinicsPage(nextPage);
        setVendorClinicsPageSize(pageSizeToUse);
      } catch (err) {
        setVendorClinicsError(err instanceof Error ? err.message : "Could not load clinics");
        setVendorClinicsData({ items: [], page: nextPage, pageSize: pageSizeToUse, total: 0 });
      }
    },
    [call, vendorClinicsPageSize]
  );

  async function openVendorClinics(vendor: AdminVendor) {
    setVendorClinics(vendor);
    setVendorClinicsData(null);
    setVendorClinicsPage(1);
    await loadVendorClinics(vendor, 1);
  }

  async function setSpaPublished(id: number, isPublished: boolean) {
    try {
      await call(`/admin/spas/${id}`, { method: "PATCH", body: { isPublished } });
      toast(isPublished ? "Listing published." : "Listing unpublished.");
      loadStats();
      loadTab();
      if (vendorClinics) await loadVendorClinics(vendorClinics, vendorClinicsPage);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Update failed", "error");
    }
  }

  async function openInquiries(spa: AdminSpa) {
    setInquiryPopup({ spaId: spa.id, spaName: spa.name });
    setInquiryItems(null);
    setInquiryError(null);
    try {
      const data = await call<{ items: AdminInquiry[] }>(`/admin/inquiries?spaId=${spa.id}&pageSize=50`);
      setInquiryItems(data.items);
    } catch (err) {
      setInquiryError(err instanceof Error ? err.message : "Could not load inquiries");
      setInquiryItems([]);
    }
  }

  async function setReviewStatus(id: number, status: "published" | "hidden") {
    const reason =
      status === "hidden"
        ? window.prompt("Optional internal reason for hiding this review:") ?? undefined
        : undefined;
    if (status === "hidden" && reason === undefined) return;
    try {
      await call(`/admin/reviews/${id}`, {
        method: "PATCH",
        body: { status, reason: reason?.trim() || undefined },
      });
      toast(status === "hidden" ? "Review hidden." : "Review restored.");
      loadStats();
      loadTab();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update review", "error");
    }
  }

  async function markMessageRead(id: number) {
    try {
      await call(`/admin/contact-messages/${id}/read`, { method: "PATCH" });
      toast("Marked as read.");
      loadStats();
      loadTab();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not update message", "error");
    }
  }

  async function deleteMessage(id: number) {
    if (!confirm("Delete this contact message? This cannot be undone.")) return;
    try {
      await call(`/admin/contact-messages/${id}`, { method: "DELETE" });
      toast("Message deleted.");
      loadStats();
      loadTab();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete message", "error");
    }
  }

  async function deleteReview(id: number) {
    if (!confirm("Permanently delete this review? This cannot be undone.")) return;
    try {
      await call(`/admin/reviews/${id}`, { method: "DELETE" });
      toast("Review deleted.");
      loadStats();
      loadTab();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not delete review", "error");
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

  const clinicFilters = (
    <form
      className="mt-4 space-y-3 rounded-2xl border border-veda-100 bg-white p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setPage(1);
        setAppliedClinic({
          clinicName,
          clinicId,
          vendorName: vendorFilterName,
          from,
          to,
          categoryIds,
          featuredOnly,
          listingStatus,
          listingOrigin,
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          Name of the clinic
          <input className={input} value={clinicName} onChange={(e) => setClinicName(e.target.value)} />
        </label>
        <label className={label}>
          Clinic ID
          <input
            className={input}
            value={clinicId}
            onChange={(e) => setClinicId(e.target.value.toUpperCase())}
            placeholder="AA0842"
          />
        </label>
        {tab === "spas" ? (
          <>
            <label className={label}>
              Vendor name
              <input
                className={input}
                value={vendorFilterName}
                onChange={(e) => setVendorFilterName(e.target.value)}
                placeholder="Business name"
              />
            </label>
            <label className={label}>
              Added by
              <select
                className={input}
                value={listingOrigin}
                onChange={(e) => setListingOrigin(e.target.value as ListingOrigin)}
              >
                <option value="all">All sources</option>
                <option value="admin">{LISTING_ORIGIN_LABEL.admin}</option>
                <option value="vendor">{LISTING_ORIGIN_LABEL.vendor}</option>
                <option value="imported">{LISTING_ORIGIN_LABEL.imported}</option>
              </select>
            </label>
          </>
        ) : null}
        <label className={label}>
          From date
          <DateField value={from} allowEmpty onChange={setFrom} />
        </label>
        <label className={label}>
          To date
          <DateField value={to} allowEmpty minDate={from ? new Date(from + "T00:00:00") : undefined} onChange={setTo} />
        </label>
      </div>
      <CategoryChips categories={categories} selected={categoryIds} onChange={setCategoryIds} />
      {tab === "spas" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {LISTING_STATUS_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setListingStatus(item.id);
                  setAppliedClinic((current) => ({ ...current, listingStatus: item.id }));
                  setPage(1);
                }}
                className={`rounded-full px-4 py-1.5 text-sm ${
                  listingStatus === item.id
                    ? "bg-veda-700 text-white"
                    : "border border-veda-300 text-veda-800 hover:bg-veda-50"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={featuredOnly}
              onChange={(e) => {
                const on = e.target.checked;
                setFeaturedOnly(on);
                setAppliedClinic((current) => ({ ...current, featuredOnly: on }));
                setPage(1);
              }}
            />
            Featured listings only
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap justify-center gap-3">
        <button type="submit" className="rounded-full bg-blue-600 px-5 py-1.5 text-sm font-medium text-white hover:bg-blue-500">
          Search
        </button>
        <button
          type="button"
          className="rounded-full border border-veda-300 bg-white px-5 py-1.5 text-sm hover:bg-veda-50"
          onClick={() => {
            setClinicName("");
            setClinicId("");
            setVendorFilterName("");
            setFrom("");
            setTo("");
            setCategoryIds([]);
            setFeaturedOnly(false);
            setListingStatus("all");
            setListingOrigin("all");
            setAppliedClinic({
              clinicName: "",
              clinicId: "",
              vendorName: "",
              from: "",
              to: "",
              categoryIds: [],
              featuredOnly: false,
              listingStatus: "all",
              listingOrigin: "all",
            });
            setPage(1);
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold text-veda-900">Admin dashboard</h1>
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href="/admin/claims" className="text-veda-700 underline hover:text-veda-900">
            Clinic claims{stats?.claimsPending ? ` (${stats.claimsPending})` : ""}
          </Link>
          <Link href="/admin/inquiries" className="text-veda-700 underline hover:text-veda-900">
            Inquiries{stats?.inquiries ? ` (${stats.inquiries})` : ""}
          </Link>
          <Link href="/admin/consultation-views" className="text-veda-700 underline hover:text-veda-900">
            Consultation views
          </Link>
          <Link href="/admin/emails" className="text-veda-700 underline hover:text-veda-900">
            Emails
          </Link>
          <Link href="/admin/cities" className="text-veda-700 underline hover:text-veda-900">
            Cities
          </Link>
          <Link href="/admin/photo-flags" className="text-veda-700 underline hover:text-veda-900">
            Photo flags{stats?.photoFlagsOpen ? ` (${stats.photoFlagsOpen})` : ""}
          </Link>
          <Link href="/admin/photo-categories" className="text-veda-700 underline hover:text-veda-900">
            Photo categories
          </Link>
          <Link href="/admin/accommodation-types" className="text-veda-700 underline hover:text-veda-900">
            Accommodation types
          </Link>
          <Link href="/admin/dietary-options" className="text-veda-700 underline hover:text-veda-900">
            Dietary options{stats?.dietaryPending ? ` (${stats.dietaryPending})` : ""}
          </Link>
          <Link href="/admin/medical-conditions" className="text-veda-700 underline hover:text-veda-900">
            Medical conditions
          </Link>
          <Link href="/admin/settings" className="text-veda-700 underline hover:text-veda-900">
            Site settings
          </Link>
        </div>
      </div>
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

      {stats ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Users", stats.users],
            ["Pending vendors", stats.vendorsPending],
            ["Published clinics", `${stats.spasPublished}/${stats.spasTotal}`],
            ["Bookings", stats.bookings],
            ["Gross bookings", money(stats.grossBookingMinor)],
            ["Platform fees", money(stats.platformFeesMinor)],
          ].map(([labelText, value]) => (
            <div key={String(labelText)} className="rounded-2xl border border-veda-100 bg-white p-3 text-center">
              <p className="text-lg font-bold text-veda-900">{value}</p>
              <p className="text-xs text-foreground/60">{labelText}</p>
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-6 flex flex-wrap gap-2">
        {(
          [
            ["vendors", `Vendors${stats?.vendorsPending ? ` (${stats.vendorsPending} pending)` : ""}`],
            ["spas", "Listings"],
            ["reviews", "Reviews"],
            ["bookings", "Bookings"],
            ["messages", `Contact Us Messages${stats?.contactUnread ? ` (${stats.contactUnread})` : ""}`],
          ] as [Tab, string][]
        ).map(([key, tabLabel]) => (
          <button
            key={key}
            onClick={() => switchTab(key)}
            className={`rounded-full px-4 py-1.5 text-sm ${
              tab === key ? "bg-veda-700 text-white" : "border border-veda-300 text-veda-800 hover:bg-veda-50"
            }`}
          >
            {tabLabel}
          </button>
        ))}
      </div>

      {tab === "vendors" ? (
        <div className="mt-4">
          <form
            className="space-y-3 rounded-2xl border border-veda-100 bg-white p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedVendor({ name: vendorName, email: vendorEmail, from: vendorFrom, to: vendorTo });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Name
                <input className={input} value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
              </label>
              <label className={label}>
                Email
                <input className={input} value={vendorEmail} onChange={(e) => setVendorEmail(e.target.value)} />
              </label>
              <label className={label}>
                From date
                <DateField value={vendorFrom} allowEmpty onChange={setVendorFrom} />
              </label>
              <label className={label}>
                To date
                <DateField value={vendorTo} allowEmpty minDate={vendorFrom ? new Date(vendorFrom + "T00:00:00") : undefined} onChange={setVendorTo} />
              </label>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="submit" className="rounded-full bg-blue-600 px-5 py-1.5 text-sm font-medium text-white hover:bg-blue-500">
                Search
              </button>
              <button
                type="button"
                className="rounded-full border border-veda-300 bg-white px-5 py-1.5 text-sm hover:bg-veda-50"
                onClick={() => {
                  setVendorName("");
                  setVendorEmail("");
                  setVendorFrom("");
                  setVendorTo("");
                  setAppliedVendor({ name: "", email: "", from: "", to: "" });
                  setPage(1);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
          <div className="mt-4 space-y-3">
            {(vendors?.items ?? []).map((v) => (
              <div key={v.id} className="rounded-2xl border border-veda-100 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-veda-900">{v.businessName}</p>
                    <p className="text-sm text-foreground/60">
                      {v.ownerName} ({v.ownerEmail}) &middot; applied {shortDate(v.createdAt)} &middot;{" "}
                      {v.spaCount} listing{v.spaCount === 1 ? "" : "s"} ({v.publishedCount} live)
                      {v.stripeOnboarded ? " · Stripe connected" : ""}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${VENDOR_STATUS_BADGE[v.status]}`}>
                    {v.status}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  {v.status !== "approved" ? (
                    <button
                      onClick={() => setVendorStatus(v.id, "approved")}
                      className="rounded-full bg-veda-700 px-4 py-1.5 text-white hover:bg-veda-600"
                    >
                      Approve
                    </button>
                  ) : null}
                  {v.status !== "suspended" ? (
                    <button
                      onClick={() => setVendorStatus(v.id, "suspended")}
                      className="rounded-full border border-red-300 px-4 py-1.5 text-red-700 hover:bg-red-50"
                    >
                      Suspend {v.publishedCount > 0 ? "(unpublishes listings)" : ""}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void openVendorClinics(v)}
                    className="rounded-full border border-veda-300 px-4 py-1.5 text-veda-800 hover:bg-veda-50"
                  >
                    View clinics ({v.spaCount})
                  </button>
                </div>
              </div>
            ))}
          </div>
          <PaginationBar
            page={vendors?.page ?? page}
            pageSize={vendors?.pageSize ?? pageSize}
            total={vendors?.total ?? 0}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      ) : null}

      {tab === "spas" ? (
        <div className="mt-4">
          <div className="mb-3 flex justify-end">
            <Link
              href="/admin/spas/new"
              className="rounded-full bg-turmeric-400 px-4 py-1.5 text-sm font-semibold text-veda-900 hover:bg-turmeric-300"
            >
              Add a clinic
            </Link>
          </div>
          {clinicFilters}
          <div className="mt-4 space-y-3">
            {(spas?.items ?? []).map((s) => (
              <AdminClinicRow
                key={s.id}
                spa={s}
                onInquiries={(spa) => void openInquiries(spa)}
                onFeatured={setFeaturedSpa}
                onPublish={(id, isPublished) => void setSpaPublished(id, isPublished)}
              />
            ))}
          </div>
          <PaginationBar
            page={spas?.page ?? page}
            pageSize={spas?.pageSize ?? pageSize}
            total={spas?.total ?? 0}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      ) : null}

      {tab === "reviews" ? (
        <div className="mt-4">
          {clinicFilters}
          <div className="mt-4 space-y-3">
            {(reviews?.items ?? []).map((r) => (
              <div key={r.id} className="rounded-2xl border border-veda-100 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <RatingStars rating={r.rating} />
                  <span className="text-xs text-foreground/50">{shortDate(r.createdAt)}</span>
                </div>
                <p className="mt-1 font-medium text-veda-900">{r.title}</p>
                <p className="mt-1 text-sm text-foreground/80">{r.body}</p>
                {r.photos?.length ? (
                  <ReviewPhotos
                    slug={r.spaSlug}
                    photos={r.photos}
                    authorName={r.authorName}
                    canFlag
                    canModerate
                  />
                ) : null}
                <p className="mt-1 text-xs text-foreground/50">
                  {r.status === "hidden" ? (
                    <span className="mr-2 rounded-full bg-red-100 px-2 py-0.5 text-red-700">hidden</span>
                  ) : (
                    <span className="mr-2 rounded-full bg-veda-100 px-2 py-0.5 text-veda-800">published</span>
                  )}
                  by {r.authorName} ({r.authorEmail}) on{" "}
                  <Link href={`/spas/${r.spaSlug}`} className="text-veda-600 hover:underline">
                    {r.spaName}
                  </Link>{" "}
                  · Clinic ID {r.clinicCode}
                </p>
                {r.moderationReason ? (
                  <p className="mt-1 text-xs text-foreground/50">Internal reason: {r.moderationReason}</p>
                ) : null}
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.status === "published" ? (
                    <button
                      onClick={() => setReviewStatus(r.id, "hidden")}
                      className="rounded-full border border-veda-300 px-4 py-1 text-xs hover:bg-veda-50"
                    >
                      Hide review
                    </button>
                  ) : (
                    <button
                      onClick={() => setReviewStatus(r.id, "published")}
                      className="rounded-full border border-veda-300 px-4 py-1 text-xs hover:bg-veda-50"
                    >
                      Restore review
                    </button>
                  )}
                  <button
                    onClick={() => deleteReview(r.id)}
                    className="rounded-full border border-red-300 px-4 py-1 text-xs text-red-700 hover:bg-red-50"
                  >
                    Delete permanently
                  </button>
                </div>
              </div>
            ))}
          </div>
          <PaginationBar
            page={reviews?.page ?? page}
            pageSize={reviews?.pageSize ?? pageSize}
            total={reviews?.total ?? 0}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      ) : null}

      {tab === "bookings" ? (
        <div className="mt-4">
          {clinicFilters}
          <div className="mt-4 space-y-3">
            {(bookings?.items ?? []).map((b) => (
              <div key={b.id} className="rounded-2xl border border-veda-100 bg-white p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-veda-900">
                    <TreatmentCaption name={b.treatmentName} categoryName={b.treatmentCategoryName} />{" "}
                    <span className="text-foreground/50">at {b.spaName}</span>
                  </p>
                  <span className="rounded-full bg-veda-50 px-2.5 py-0.5 text-xs font-medium text-veda-800">
                    {b.statusCode.replace("_", " ")}
                  </span>
                </div>
                <p className="mt-1 font-medium text-veda-800">Booking ref number: {b.code}</p>
                <p className="mt-1 text-foreground/70">
                  Clinic ID {b.clinicCode} &middot; {shortDate(b.startsAt)} &middot; {b.guestName} &middot; {b.partySize}{" "}
                  guest{b.partySize === 1 ? "" : "s"}
                </p>
                <p className="mt-1">
                  {money(b.totalMinor)} total &middot; {money(b.paidMinor)} paid online &middot;{" "}
                  <span className="text-veda-700">{money(b.platformFeeMinor)} platform fee</span>
                </p>
              </div>
            ))}
          </div>
          <PaginationBar
            page={bookings?.page ?? page}
            pageSize={bookings?.pageSize ?? pageSize}
            total={bookings?.total ?? 0}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      ) : null}

      {tab === "messages" ? (
        <div className="mt-4">
          <form
            className="space-y-3 rounded-2xl border border-veda-100 bg-white p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedContact({ name: contactName, email: contactEmail });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                Name
                <input className={input} value={contactName} onChange={(e) => setContactName(e.target.value)} />
              </label>
              <label className={label}>
                Email
                <input className={input} value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="submit" className="rounded-full bg-blue-600 px-5 py-1.5 text-sm font-medium text-white hover:bg-blue-500">
                Search
              </button>
              <button
                type="button"
                className="rounded-full border border-veda-300 bg-white px-5 py-1.5 text-sm hover:bg-veda-50"
                onClick={() => {
                  setContactName("");
                  setContactEmail("");
                  setAppliedContact({ name: "", email: "" });
                  setPage(1);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-veda-100 bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-veda-100 bg-veda-50 text-xs uppercase tracking-wide text-foreground/60">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Phone#</th>
                  <th className="px-4 py-3 font-medium">Message</th>
                  <th className="px-4 py-3 font-medium"> </th>
                </tr>
              </thead>
              <tbody>
                {(messages?.items ?? []).map((m) => (
                  <tr key={m.id} className={`border-b border-veda-50 last:border-0 ${m.isRead ? "" : "bg-veda-50/70"}`}>
                    <td className={`whitespace-nowrap px-4 py-3 align-top ${m.isRead ? "" : "font-semibold text-veda-900"}`}>
                      {m.name}
                    </td>
                    <td className="px-4 py-3 align-top break-all">{m.email}</td>
                    <td className="whitespace-nowrap px-4 py-3 align-top">{m.phone}</td>
                    <td className="max-w-sm px-4 py-3 align-top">
                      {m.subject ? <p className="font-medium text-veda-900">{m.subject}</p> : null}
                      <p className="whitespace-pre-wrap text-foreground/80">{m.message}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-top">
                      <div className="flex flex-col gap-2 sm:flex-row">
                        {!m.isRead ? (
                          <button
                            type="button"
                            onClick={() => markMessageRead(m.id)}
                            className="rounded-full bg-veda-700 px-3 py-1 text-xs text-white hover:bg-veda-600"
                          >
                            Mark as read
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => deleteMessage(m.id)}
                          className="rounded-full border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {(messages?.items ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-foreground/50">
                      No contact messages.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <PaginationBar
            page={messages?.page ?? page}
            pageSize={messages?.pageSize ?? pageSize}
            total={messages?.total ?? 0}
            pageSizes={[10, 20, 30]}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
          />
        </div>
      ) : null}

      <FeaturedClinicModal
        spa={featuredSpa}
        call={call}
        onClose={() => setFeaturedSpa(null)}
        onSaved={() => {
          loadTab();
          if (vendorClinics) void loadVendorClinics(vendorClinics, vendorClinicsPage);
        }}
      />

      {vendorClinics ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="presentation">
          <button
            type="button"
            aria-label="Dismiss clinics"
            className="absolute inset-0 bg-veda-950/55"
            onClick={() => {
              if (inquiryPopup || featuredSpa) return;
              setVendorClinics(null);
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Clinics for ${vendorClinics.businessName}`}
            className="relative max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-3xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-veda-900">{vendorClinics.businessName}</h2>
                <p className="text-sm text-foreground/60">
                  Clinics ({vendorClinicsData?.total ?? "…"})
                </p>
              </div>
              <button
                type="button"
                aria-label="Close clinics"
                className="grid h-9 w-9 place-items-center rounded-full text-2xl leading-none text-foreground/45 hover:bg-veda-50"
                onClick={() => setVendorClinics(null)}
              >
                &times;
              </button>
            </div>
            {vendorClinicsError ? <p className="mt-3 text-sm text-red-600">{vendorClinicsError}</p> : null}
            <div className="mt-4 space-y-3">
              {vendorClinicsData ? (
                vendorClinicsData.items.length > 0 ? (
                  vendorClinicsData.items.map((s) => (
                    <AdminClinicRow
                      key={s.id}
                      spa={s}
                      onInquiries={(spa) => void openInquiries(spa)}
                      onFeatured={setFeaturedSpa}
                      onPublish={(id, isPublished) => void setSpaPublished(id, isPublished)}
                    />
                  ))
                ) : (
                  <p className="text-sm text-foreground/50">This vendor has no clinics yet.</p>
                )
              ) : (
                <p className="text-sm text-foreground/50">Loading…</p>
              )}
            </div>
            {vendorClinicsData ? (
              <PaginationBar
                page={vendorClinicsData.page}
                pageSize={vendorClinicsData.pageSize}
                total={vendorClinicsData.total}
                onPage={(next) => void loadVendorClinics(vendorClinics, next)}
                onPageSize={(n) => void loadVendorClinics(vendorClinics, 1, n)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {inquiryPopup ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" role="presentation">
          <button
            type="button"
            aria-label="Dismiss"
            className="absolute inset-0 bg-veda-950/55"
            onClick={() => setInquiryPopup(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Inquiries for ${inquiryPopup.spaName}`}
            className="relative max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-3xl bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-veda-900">{inquiryPopup.spaName}</h2>
                <p className="text-sm text-foreground/60">Inquiries ({inquiryItems?.length ?? "…"})</p>
              </div>
              <button
                type="button"
                aria-label="Close"
                className="grid h-9 w-9 place-items-center rounded-full text-2xl leading-none text-foreground/45 hover:bg-veda-50"
                onClick={() => setInquiryPopup(null)}
              >
                &times;
              </button>
            </div>
            {inquiryError ? <p className="mt-3 text-sm text-red-600">{inquiryError}</p> : null}
            <div className="mt-4">
              {inquiryItems ? (
                <InquiryTable items={inquiryItems} showClinic={false} />
              ) : (
                <p className="text-sm text-foreground/50">Loading…</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
