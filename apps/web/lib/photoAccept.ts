/** File-picker accept list. JFIF/JPE are JPEG with a different filename. */
export const PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".jfif", ".jpe", ".png", ".webp"] as const;
export const PHOTO_ACCEPT =
  "image/jpeg,image/jpg,image/jfif,image/pjpeg,image/png,image/webp,.jpg,.jpeg,.jfif,.jpe,.png,.webp";
export const PHOTO_ACCEPT_WITH_GIF = `${PHOTO_ACCEPT},image/gif,.gif`;
export const CLAIM_FILE_ACCEPT = `application/pdf,.pdf,${PHOTO_ACCEPT}`;
export const PHOTO_TYPES_HINT = `(Allowed file types - ${PHOTO_EXTENSIONS.join(", ")})`;
