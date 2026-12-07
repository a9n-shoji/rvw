const CANONICAL_INTEGER = /^(?:0|[1-9]\d*)$/;

/**
 * A decimal integer with no exponent, fraction, sign, or leading zero.
 * The match must be the whole string: `Number` trims one trailing line terminator.
 * Returns undefined when the text or the range is not canonical.
 */
export function parseCanonicalInteger(
  value: string,
  bounds: { min: number; max: number },
): number | undefined {
  const match = CANONICAL_INTEGER.exec(value);
  if (match?.[0] !== value) return undefined;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < bounds.min || number > bounds.max) return undefined;
  return number;
}
