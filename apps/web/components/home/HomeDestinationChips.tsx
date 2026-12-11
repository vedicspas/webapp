import Link from "next/link";
import type { City } from "@vedic/shared";

/** Previous Popular destinations chip row. Swap this in on `page.tsx` to revert the photo tiles. */
export function HomeDestinationChips({ cities }: { cities: City[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {cities.map((city) => (
        <Link
          key={city.id}
          href={`/spas?cityId=${city.id}`}
          className="rounded-full border border-veda-200 bg-white px-4 py-1.5 text-sm text-veda-800 shadow-sm hover:border-veda-400 hover:bg-veda-50"
        >
          {city.name}
        </Link>
      ))}
    </div>
  );
}
