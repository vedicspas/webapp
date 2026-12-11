import { execute, queryOne } from "../db/pool.js";
import { staticCache } from "../cache/staticCache.js";

function tidyCityName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, 100);
}

function coord(n: number | null | undefined): number {
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

function findCityId(countryId: number, name: string): number | undefined {
  const needle = name.toLowerCase();
  return staticCache.cities.find(
    (c) => c.countryId === countryId && c.name.toLowerCase() === needle
  )?.id;
}

/** Find or create a cities row. New cities stay off the homepage until an admin approves them. */
export async function ensureCity(input: {
  countryId: number;
  name: string;
  lat?: number | null;
  lng?: number | null;
}): Promise<number | null> {
  const name = tidyCityName(input.name);
  if (!name || !staticCache.country(input.countryId)) return null;

  const existing = findCityId(input.countryId, name);
  if (existing) return existing;

  try {
    const result = await execute(
      `INSERT INTO cities (country_id, name, lat, lng, show_on_home)
       VALUES (?,?,?,?,0)`,
      [input.countryId, name, coord(input.lat), coord(input.lng)]
    );
    await staticCache.reload();
    return result.insertId;
  } catch (err) {
    if ((err as { code?: string }).code !== "ER_DUP_ENTRY") throw err;
    await staticCache.reload();
    const again = findCityId(input.countryId, name);
    if (again) return again;
    const row = await queryOne<{ id: number }>(
      "SELECT id FROM cities WHERE country_id = ? AND name = ?",
      [input.countryId, name]
    );
    return row?.id ?? null;
  }
}
