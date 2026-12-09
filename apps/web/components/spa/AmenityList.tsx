"use client";

import { useMetaStore } from "@/stores/metaStore";
import { ChipClamp } from "@/components/spa/ChipClamp";

function TickItem({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm leading-5 text-foreground/80">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0 text-neutral-400"
        aria-hidden
      >
        <path d="M5 13l4 4L19 7" />
      </svg>
      {name}
    </span>
  );
}

export function AmenityList({
  amenityIds,
  extraNames = [],
}: {
  amenityIds: number[];
  extraNames?: string[];
}) {
  const amenities = useMetaStore((s) => s.meta.amenities);
  const list = amenities.filter((a) => amenityIds.includes(a.id));
  const extras = extraNames.map((name) => name.trim()).filter(Boolean);

  if (list.length === 0 && extras.length === 0) return null;

  return (
    <div className="mt-2">
      <ChipClamp className="flex flex-wrap gap-x-5 gap-y-2">
        {list.map((a) => (
          <TickItem key={a.id} name={a.name} />
        ))}
        {extras.map((name) => (
          <TickItem key={`other-${name.toLowerCase()}`} name={name} />
        ))}
      </ChipClamp>
    </div>
  );
}
