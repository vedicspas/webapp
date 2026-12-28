import { execute, query, queryOne } from "../db/pool.js";
import { saveSpaPhotoFile } from "./uploads.js";

export async function appendUploadedSpaPhoto(
  spaId: number,
  buffer: Buffer,
  mimeType: string,
  title: string
): Promise<{ id: number; url: string; title: string; alt: string }> {
  const max = await queryOne<{ m: number }>(
    "SELECT COALESCE(MAX(sort_order), -1) AS m FROM spa_photos WHERE spa_id = ?",
    [spaId]
  );
  const nextOrder = Number(max?.m ?? -1) + 1;
  const saved = await saveSpaPhotoFile(spaId, buffer, mimeType);
  const caption = title.slice(0, 200);
  const result = await execute(
    "INSERT INTO spa_photos (spa_id, url, alt, sort_order) VALUES (?,?,?,?)",
    [spaId, saved.relativeUrl, caption, nextOrder]
  );
  return { id: result.insertId, url: saved.absoluteUrl, title: caption, alt: caption };
}

/** Lowest sort_order is the cover (search cards, listing gallery, OG image). */
export async function setSpaPhotoCover(spaId: number, photoId: number): Promise<boolean> {
  const owned = await queryOne<{ id: number }>(
    "SELECT id FROM spa_photos WHERE id = ? AND spa_id = ?",
    [photoId, spaId]
  );
  if (!owned) return false;
  const photos = await query<{ id: number }>(
    "SELECT id FROM spa_photos WHERE spa_id = ? ORDER BY sort_order, id",
    [spaId]
  );
  const ordered = [photoId, ...photos.map((p) => p.id).filter((id) => id !== photoId)];
  for (let i = 0; i < ordered.length; i++) {
    await execute("UPDATE spa_photos SET sort_order = ? WHERE id = ? AND spa_id = ?", [i, ordered[i], spaId]);
  }
  return true;
}

export function multipartField(file: { fields?: Record<string, unknown> }, names: string[]): string {
  for (const name of names) {
    const raw = file.fields?.[name];
    if (!raw) continue;
    const one = Array.isArray(raw) ? raw[0] : raw;
    if (one && typeof one === "object" && "value" in one) {
      return String((one as { value?: unknown }).value ?? "");
    }
  }
  return "";
}
