import { z } from "zod";

const CANONICAL_INTEGER = /^(?:0|[1-9]\d*)$/;

/**
 * The matched text has to be the whole string. `Number` trims one trailing line
 * terminator, so a match that stops before that terminator is not canonical.
 */
function isCanonicalInteger(value: string): boolean {
  const match = CANONICAL_INTEGER.exec(value);
  return match?.[0] === value;
}

/** A decimal integer with no exponent, fraction, sign, leading zero, or trailing line break. */
export function canonicalInteger(bounds: { min: number; max: number; fallback?: number }) {
  const parsed = z
    .string()
    .refine(isCanonicalInteger)
    .refine((value) => {
      const number = Number(value);
      return Number.isSafeInteger(number) && number >= bounds.min && number <= bounds.max;
    })
    .transform((value) => Number(value));
  return bounds.fallback === undefined ? parsed : parsed.default(bounds.fallback);
}
