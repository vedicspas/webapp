import Link from "next/link";
import type { City } from "@vedic/shared";
import { RemotePhoto } from "@/components/RemotePhoto";

export function homeDestinationCities(cities: City[]): City[] {
  return cities
    .filter((city) => city.showOnHome)
    .sort((a, b) => {
      const aHas = (a.publishedSpaCount ?? 0) > 0 ? 0 : 1;
      const bHas = (b.publishedSpaCount ?? 0) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      return a.name.localeCompare(b.name);
    });
}

function tileSrc(city: City): string | null {
  return city.photoUrl || city.coverPhotoUrl || null;
}

export function HomeDestinationTiles({ cities }: { cities: City[] }) {
  const listed = homeDestinationCities(cities);
  if (listed.length === 0) {
    return <p className="text-sm text-foreground/60">Destinations will appear here once they are approved.</p>;
  }

  return (
    <div className="flex flex-wrap gap-4">
      {listed.map((city) => {
        const src = tileSrc(city);
        return (
          <Link
            key={city.id}
            href={`/spas?cityId=${city.id}`}
            className="group w-[9.5rem] shrink-0 sm:w-[10.75rem]"
          >
            <span className="block aspect-[4/3] overflow-hidden rounded-2xl bg-veda-100 shadow-sm">
              {src ? (
                <RemotePhoto
                  src={src}
                  alt={city.name}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-lg font-semibold text-veda-600">
                  {city.name.slice(0, 1)}
                </span>
              )}
            </span>
            <span className="mt-2 block text-center text-base font-bold text-veda-900">{city.name}</span>
          </Link>
        );
      })}
    </div>
  );
}
