/** JPEG aliases used by cameras, Windows, and older browsers (JFIF / progressive JPEG). */
export const JPEG_EXTENSIONS = new Set([".jpg", ".jpeg", ".jfif", ".jpe"]);
export const JPEG_MIME_TYPES = new Set(["image/jpeg", "image/jpg", "image/jfif", "image/pjpeg"]);

export function normalizeMime(mime: string): string {
  return mime.toLowerCase().split(";")[0].trim();
}

export function listingPhotoExt(mimeType: string): string | undefined {
  const mime = normalizeMime(mimeType);
  if (JPEG_MIME_TYPES.has(mime)) return ".jpg";
  if (mime === "image/png") return ".png";
  if (mime === "image/webp") return ".webp";
  if (mime === "image/gif") return ".gif";
  return undefined;
}

export function claimFileExt(mimeType: string): string | undefined {
  const mime = normalizeMime(mimeType);
  if (mime === "application/pdf") return ".pdf";
  if (JPEG_MIME_TYPES.has(mime)) return ".jpg";
  if (mime === "image/png") return ".png";
  if (mime === "image/webp") return ".webp";
  return undefined;
}
