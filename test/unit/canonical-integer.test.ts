import { describe, expect, it } from "vitest";
import { commentWatchOptionsSchema, walkthroughListOptionsSchema } from "../../src/cli/schemas.js";
import { pullRequestListQuerySchema } from "../../src/server/schemas.js";
import { canonicalInteger } from "../../src/shared/canonical-integer.js";

describe("canonical integers", () => {
  it("keeps a decimal integer and the documented defaults", () => {
    expect(canonicalInteger({ min: 0, max: 10 }).parse("0")).toBe(0);
    expect(canonicalInteger({ min: 1, max: 10 }).parse("10")).toBe(10);
    expect(walkthroughListOptionsSchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(walkthroughListOptionsSchema.parse({ limit: "100", offset: "12" })).toEqual({
      limit: 100,
      offset: 12,
    });
    expect(
      pullRequestListQuerySchema.parse({
        hideArchived: "true",
        hideClosedOrMerged: "false",
      }),
    ).toMatchObject({ offset: 0, limit: 50, hideClosedOrMerged: false });
  });

  it("rejects a value that only becomes an integer after coercion", () => {
    const schema = canonicalInteger({ min: 1, max: 100, fallback: 10 });
    for (const value of ["1e2", "10.0", " 10", "08", "", "10\n", "10\r", "10\u2028", "10\u2029"]) {
      expect(() => schema.parse(value), JSON.stringify(value)).toThrow();
    }
    expect(() => commentWatchOptionsSchema.parse({ jsonSeq: true, interval: "1e1" })).toThrow();
    expect(() =>
      pullRequestListQuerySchema.parse({
        offset: "1e2",
        hideArchived: "true",
        hideClosedOrMerged: "true",
      }),
    ).toThrow();
  });
});
