import { z } from "zod";
import { isHttpUrl, normalizeHttpUrl } from "@vedic/shared";

export { isHttpUrl, normalizeHttpUrl };

export const optionalHttpUrl = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => normalizeHttpUrl(value ?? null))
  .refine((value) => value === null || value.length <= 500, {
    message: "URL is too long",
  })
  .refine((value) => value === null || isHttpUrl(value), {
    message: "Enter a valid link",
  });
