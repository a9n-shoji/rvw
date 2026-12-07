import { describe, expect, it } from "vitest";
import { parseLsTree, parseNameStatus } from "../../src/infrastructure/git/git-client.js";

describe("git output bounds", () => {
  it("keeps numeric blob sizes and absent sizes", () => {
    const entries = parseLsTree(
      Buffer.from(["100644 blob abc 12\tfile.txt", "100644 blob def -\tmissing", ""].join("\0")),
    );
    expect(entries.map((entry) => entry.size)).toEqual([12, null]);
    expect(entries.map((entry) => entry.type)).toEqual(["blob", "blob"]);
  });

  it("rejects a size that is not a safe integer", () => {
    expect(() => parseLsTree(Buffer.from("100644 blob abc 1e2\tfile.txt\0"))).toThrow(
      expect.objectContaining({ code: "INTERNAL_ERROR" }),
    );
    expect(() => parseLsTree(Buffer.from("100644 blob abc -\tfile.txt\0"))).not.toThrow();
  });

  it("rejects an object type other than blob or commit", () => {
    expect(() => parseLsTree(Buffer.from("040000 tree abc -\tdir\0"))).toThrow(
      expect.objectContaining({ code: "INTERNAL_ERROR" }),
    );
  });

  it("accepts the name-status codes git emits for a commit range", () => {
    const files = parseNameStatus(
      Buffer.from(["M", "src/a.ts", "R100", "old.ts", "new.ts", "A", "added.ts", ""].join("\0")),
    );
    expect(files.map((file) => file.kind)).toEqual(["modified", "renamed", "added"]);
    expect(files[1]?.similarity).toBe(100);
  });

  it("rejects an unknown name-status code and a non-integer similarity", () => {
    const invalid = { code: "INTERNAL_ERROR" } as const;
    expect(() => parseNameStatus(Buffer.from(["U", "conflict.ts", ""].join("\0")))).toThrow(
      expect.objectContaining(invalid),
    );
    expect(() => parseNameStatus(Buffer.from(["R1e2", "old.ts", "new.ts", ""].join("\0")))).toThrow(
      expect.objectContaining(invalid),
    );
    expect(() => parseNameStatus(Buffer.from(["R101", "old.ts", "new.ts", ""].join("\0")))).toThrow(
      expect.objectContaining(invalid),
    );
  });
});
