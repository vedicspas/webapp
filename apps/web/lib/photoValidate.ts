import { MAX_REVIEW_PHOTO_BYTES } from "@vedic/shared";

export type SniffedImage = "jpeg" | "png" | "webp";

const JPEG_EXTS = new Set([".jpg", ".jpeg", ".jfif", ".jpe"]);

export function sniffImageBytes(bytes: ArrayLike<number>): SniffedImage | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff === "RIFF" && webp === "WEBP") return "webp";
  return null;
}

export function fileExtension(name: string): string | null {
  const m = name.toLowerCase().match(/(\.[a-z0-9]+)$/);
  return m ? m[1] : null;
}

export function extensionForKind(kind: SniffedImage): string {
  if (kind === "jpeg") return ".jpg";
  if (kind === "png") return ".png";
  return ".webp";
}

export function extensionMatches(name: string, kind: SniffedImage): boolean {
  const ext = fileExtension(name);
  if (!ext) return false;
  if (kind === "jpeg") return JPEG_EXTS.has(ext);
  if (kind === "png") return ext === ".png";
  return ext === ".webp";
}

export function canonicalPhotoName(name: string, kind: SniffedImage): string {
  const trimmed = name.trim() || "photo";
  const base = trimmed.replace(/\.[^.]+$/, "").replace(/[^\w\-]+/g, "_") || "photo";
  return `${base}${extensionForKind(kind)}`;
}

export function mimeForKind(kind: SniffedImage): string {
  if (kind === "jpeg") return "image/jpeg";
  if (kind === "png") return "image/png";
  return "image/webp";
}

export async function validatePickedPhoto(file: File): Promise<string | null> {
  if (file.size === 0) return "That photo file is empty.";
  if (file.size > MAX_REVIEW_PHOTO_BYTES) return "Each photo must be 5 MB or smaller.";
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const kind = sniffImageBytes(head);
  if (!kind) return "Photos must be JPEG, PNG, or WebP.";
  return null;
}

export async function fileWithCanonicalName(
  blob: Blob,
  name: string,
  type: string,
  lastModified: number
): Promise<File> {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const kind = sniffImageBytes(head);
  const finalName = kind ? canonicalPhotoName(name || "photo", kind) : name || "photo.jpg";
  const mime = kind ? mimeForKind(kind) : type;
  return new File([blob], finalName, { type: mime, lastModified });
}
