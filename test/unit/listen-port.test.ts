import { describe, expect, it } from "vitest";
import { parseListenPort } from "../../src/cli/main.js";

describe("listen port", () => {
  it("accepts a canonical port from 0 to 65535", () => {
    expect(parseListenPort("0")).toBe(0);
    expect(parseListenPort("80")).toBe(80);
    expect(parseListenPort("65535")).toBe(65535);
  });

  it("rejects a value Number would coerce into a port", () => {
    for (const value of ["", "1e2", "10.0", " 80", "08", "65536", "-1"]) {
      expect(() => parseListenPort(value), value).toThrow(/portは0〜65535の整数です/);
    }
  });
});
