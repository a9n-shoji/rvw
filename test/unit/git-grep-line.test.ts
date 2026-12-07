import { describe, expect, it } from "vitest";
import {
  gitGrepWasTruncated,
  parseGitGrepOutput,
} from "../../src/infrastructure/git/git-client.js";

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

  it("applies the result cap after the whole-word boundary", () => {
    const rejected = Buffer.concat(
      Array.from({ length: 3 }, (_, index) =>
        record("abc:skip.txt", String(index + 1), "category"),
      ),
    );
    const kept = record("abc:keep.txt", "9", "a-b");
    const parsed = parseGitGrepOutput(
      Buffer.concat([rejected, kept]),
      "-",
      {
        matchCase: true,
        wholeWord: true,
      },
      1,
    );
    expect(parsed.results).toEqual([
      {
        path: "keep.txt",
        line: 9,
        text: "a-b",
        matches: [{ start: 1, end: 2 }],
      },
    ]);
    expect(parsed.offset).toBe(rejected.length + kept.length);
  });

  it("leaves unread output when a later whole-word match exceeds the cap", () => {
    const parsed = parseGitGrepOutput(
      Buffer.concat([record("abc:a.txt", "1", "a-b"), record("abc:b.txt", "2", "a-b")]),
      "-",
      { matchCase: true, wholeWord: true },
      1,
    );
    expect(parsed.results).toHaveLength(1);
    expect(parsed.offset).toBeLessThan(
      record("abc:a.txt", "1", "a-b").length + record("abc:b.txt", "2", "a-b").length,
    );
  });

  it("drops a truncated trailing fragment before a whole-word match", () => {
    const kept = record("abc:keep.txt", "1", "cat");
    const fullCut = record("abc:cut.txt", "1", "category");
    const incomplete = Buffer.from("abc:cut.txt\x001\x00cat");
    const cap = kept.length + incomplete.length;
    const stdout = Buffer.concat([kept, fullCut]).subarray(0, cap);
    expect(stdout.subarray(kept.length).equals(incomplete)).toBe(true);
    const wholeWord = { matchCase: true, wholeWord: true };
    const parsed = parseGitGrepOutput(stdout, "cat", wholeWord, 500, true);
    expect(parsed.results).toEqual([
      {
        path: "keep.txt",
        line: 1,
        text: "cat",
        matches: [{ start: 0, end: 3 }],
      },
    ]);
    expect(parsed.offset).toBe(kept.length);
  });

  it("keeps a complete last line when truncated stdout ends on a newline", () => {
    const stdout = record("abc:keep.txt", "4", "cat");
    const parsed = parseGitGrepOutput(
      stdout,
      "cat",
      { matchCase: true, wholeWord: true },
      500,
      true,
    );
    expect(parsed.results).toEqual([
      {
        path: "keep.txt",
        line: 4,
        text: "cat",
        matches: [{ start: 0, end: 3 }],
      },
    ]);
    expect(parsed.offset).toBe(stdout.length);
  });

  it("does not treat a fully read exact cap as truncated", () => {
    const stdout = Buffer.concat([
      record("abc:a.txt", "1", "needle"),
      record("abc:b.txt", "1", "needle"),
    ]);
    const exact = parseGitGrepOutput(stdout, "needle", options, 2);
    expect(exact.results).toHaveLength(2);
    expect(gitGrepWasTruncated(exact, stdout.length, false)).toBe(false);

    const capped = parseGitGrepOutput(stdout, "needle", options, 1);
    expect(capped.results).toHaveLength(1);
    expect(gitGrepWasTruncated(capped, stdout.length, false)).toBe(true);
    expect(gitGrepWasTruncated(exact, stdout.length, true)).toBe(true);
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
