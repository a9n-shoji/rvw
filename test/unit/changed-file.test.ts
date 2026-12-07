import { describe, expect, it } from "vitest";
import { changeForPath, changeKindsByPath } from "../../src/domain/changed-file.js";
import type { ChangedFile } from "../../src/domain/models.js";

const renamed: ChangedFile = {
  kind: "renamed",
  status: "R100",
  similarity: 100,
  oldPath: "src/old.ts",
  newPath: "src/new.ts",
};
const added: ChangedFile = {
  kind: "added",
  status: "A",
  similarity: null,
  oldPath: null,
  newPath: "src/old.ts",
};

describe("change path identity", () => {
  it("follows a rename when its old path is no longer a file", () => {
    expect(changeForPath("src/old.ts", [renamed])).toBe(renamed);
    expect(changeForPath("src/new.ts", [renamed])).toBe(renamed);
    expect(changeKindsByPath([renamed]).get("src/old.ts")).toBe("renamed");
    expect(changeKindsByPath([renamed]).get("src/new.ts")).toBe("renamed");
  });

  it("keeps the new file when a rename left that path, in either order", () => {
    for (const changes of [
      [renamed, added],
      [added, renamed],
    ]) {
      expect(changeForPath("src/old.ts", changes)).toBe(added);
      expect(changeForPath("src/new.ts", changes)).toBe(renamed);
      const kinds = changeKindsByPath(changes);
      expect(kinds.get("src/old.ts")).toBe("added");
      expect(kinds.get("src/new.ts")).toBe("renamed");
    }
  });
});
