import { z } from "zod";

const CANONICAL_INTEGER = /^(?:0|[1-9]\d*)$/;

/** A decimal integer with no exponent, fraction, sign, or leading zero. */
export function canonicalInteger(bounds: { min: number; max: number; fallback?: number }) {
  const parsed = z
    .string()
    .regex(CANONICAL_INTEGER)
    .refine((value) => {
      const number = Number(value);
      return Number.isSafeInteger(number) && number >= bounds.min && number <= bounds.max;
    })
    .transform((value) => Number(value));
  return bounds.fallback === undefined ? parsed : parsed.default(bounds.fallback);
}
