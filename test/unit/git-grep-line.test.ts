import { describe, expect, it } from "vitest";
import { parseGitGrepOutput } from "../../src/infrastructure/git/git-client.js";

const options = { matchCase: true, wholeWord: false };

function record(path: string, line: string, text: string): Buffer {
  return Buffer.from(`${path}\0${line}\0${text}\n`);
}

describe("git grep lines", () => {
  it("keeps a numeric line and the path after the commit prefix", () => {
    const parsed = parseGitGrepOutput(
      record("abc:search.txt", "12", "needle here"),
      "needle",
      options,
    );
    expect(parsed.results).toEqual([
      {
        path: "search.txt",
        line: 12,
        text: "needle here",
        matches: [{ start: 0, end: 6 }],
      },
    ]);
  });

  it("rejects a line that is not a positive integer", () => {
    const invalid = { code: "INTERNAL_ERROR" } as const;
    expect(() =>
      parseGitGrepOutput(record("search.txt", "1e2", "needle"), "needle", options),
    ).toThrow(expect.objectContaining(invalid));
    expect(() =>
      parseGitGrepOutput(record("search.txt", "0", "needle"), "needle", options),
    ).toThrow(expect.objectContaining(invalid));
  });
});
