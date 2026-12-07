import { describe, expect, it } from "vitest";
import { parseCanonicalInteger } from "../../src/shared/parse-canonical-integer.js";

describe("parseCanonicalInteger", () => {
  const ports = { min: 0, max: 65_535 };
  const lines = { min: 1, max: Number.MAX_SAFE_INTEGER };

  it("accepts a canonical integer inside the caller's range", () => {
    expect(parseCanonicalInteger("0", ports)).toBe(0);
    expect(parseCanonicalInteger("65535", ports)).toBe(65_535);
    expect(parseCanonicalInteger("1", lines)).toBe(1);
    expect(parseCanonicalInteger(String(Number.MAX_SAFE_INTEGER), lines)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it("rejects text that Number would coerce, and values outside the range", () => {
    for (const value of ["", "08", "1e2", "10.0", " 10", "-1", "10\n", "10\r", "65536"]) {
      expect(parseCanonicalInteger(value, ports), JSON.stringify(value)).toBeUndefined();
    }
    expect(parseCanonicalInteger("0", lines)).toBeUndefined();
    expect(parseCanonicalInteger(String(Number.MAX_SAFE_INTEGER + 1), lines)).toBeUndefined();
  });
});
