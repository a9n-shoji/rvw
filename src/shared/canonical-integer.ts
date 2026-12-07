import { z } from "zod";
import { parseCanonicalInteger } from "./parse-canonical-integer.js";

/** A Zod string schema for one canonical integer. An omitted value uses `fallback` when set. */
export function canonicalInteger(bounds: { min: number; max: number; fallback?: number }) {
  const range = { min: bounds.min, max: bounds.max };
  const parsed = z
    .string()
    .refine((value) => parseCanonicalInteger(value, range) !== undefined)
    .transform((value) => {
      const number = parseCanonicalInteger(value, range);
      if (number === undefined) throw new Error("Expected a canonical integer.");
      return number;
    });
  return bounds.fallback === undefined ? parsed : parsed.default(bounds.fallback);
}
