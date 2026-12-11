import Link from "next/link";
import { getFeaturedSpas, getMetaSafe, searchSpas } from "@/lib/api";
import { SpaCard } from "@/components/SpaCard";
import { FeaturedClinics } from "@/components/FeaturedClinics";
import { HomeSearchBar } from "@/components/HomeSearchBar";

// Fully prerendered at build time, refreshed in the background every 5 minutes.
export const revalidate = 300;

export default async function HomePage() {
  const meta = await getMetaSafe();
  const featuredClinics = await getFeaturedSpas().catch(() => ({
    items: [] as Awaited<ReturnType<typeof getFeaturedSpas>>["items"],
  }));
  const topRated = await searchSpas("sort=rating&page=1").catch(() => ({
    items: [] as Awaited<ReturnType<typeof searchSpas>>["items"],
    page: 1,
    pageSize: 12,
    total: 0,
  }));

  return (
    <div>
      <section className="px-4 pb-8 pt-8">
        <div className="mx-auto max-w-6xl text-center">
          <h1 className="text-3xl font-bold leading-tight text-veda-900 sm:text-5xl">
            Find Ayurvedic care that fits your needs
          </h1>
          <p className="mt-3 text-veda-700 sm:text-lg">
            Compare clinics, treatments, stays, and practical details before you travel.
          </p>
          <div className="mt-6">
            <HomeSearchBar />
          </div>
        </div>
      </section>

      <FeaturedClinics spas={featuredClinics.items} />

      <section className="mx-auto max-w-6xl px-4 pb-10 pt-8">
        <h2 className="mb-4 text-xl font-semibold text-veda-900">Popular destinations</h2>
        <div className="flex flex-wrap gap-2">
          {meta.cities.map((city) => (
            <Link
              key={city.id}
              href={`/spas?cityId=${city.id}`}
              className="rounded-full border border-veda-200 bg-white px-4 py-1.5 text-sm text-veda-800 shadow-sm hover:border-veda-400 hover:bg-veda-50"
            >
              {city.name}
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-6">
        <h2 className="mb-4 text-xl font-semibold text-veda-900">Treatments &amp; programs</h2>
        <div className="flex flex-wrap gap-2">
          {meta.treatmentCategories.map((cat) => (
            <Link
              key={cat.id}
              href={`/spas?categoryId=${cat.id}`}
              className="rounded-full bg-turmeric-100 px-4 py-1.5 text-sm text-turmeric-800 hover:bg-turmeric-200"
            >
              {cat.name}
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pt-6 pb-0 -mb-4">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-xl font-semibold text-veda-900">Top rated centers</h2>
          <Link href="/spas" className="text-sm text-veda-600 underline">
            View all
          </Link>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {topRated.items.slice(0, 8).map((spa) => (
            <SpaCard key={spa.id} spa={spa} />
          ))}
        </div>
        <p className="mt-8 text-center">
          <Link href="/spas" className="text-[1.05rem] text-veda-600 underline">
            Explore more centers
          </Link>
        </p>
      </section>
    </div>
  );
}
