"use client";

import { useMetaStore } from "@/stores/metaStore";

const fallbackClass = "mt-1 w-full rounded-lg border border-veda-200 px-3 py-2 text-sm";

export function PhotoCategorySelect({
  value,
  onChange,
  className,
  id,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  className?: string;
  id?: string;
}) {
  const categories = useMetaStore((s) => s.meta.photoCategories);
  return (
    <select
      id={id}
      className={className ?? fallbackClass}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="">Uncategorized</option>
      {categories.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
