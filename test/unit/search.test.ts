import { describe, expect, it } from "vitest";
import { findFixedStringMatches, takeSearchResults } from "../../src/domain/search.js";

describe("fixed-string search matching", () => {
  it("finds every non-overlapping occurrence with case-insensitive matching", () => {
    expect(
      findFixedStringMatches("Fixture fixture fixtures", "fixture", {
        matchCase: false,
        wholeWord: false,
      }),
    ).toEqual([
      { start: 0, end: 7 },
      { start: 8, end: 15 },
      { start: 16, end: 23 },
    ]);
  });

  it("honors case and Unicode-aware whole-word boundaries", () => {
    const text = "Test test testing _test 日本 日本語";
    expect(findFixedStringMatches(text, "Test", { matchCase: true, wholeWord: true })).toEqual([
      { start: 0, end: 4 },
    ]);
    expect(findFixedStringMatches(text, "test", { matchCase: false, wholeWord: true })).toEqual([
      { start: 0, end: 4 },
      { start: 5, end: 9 },
    ]);
    expect(findFixedStringMatches(text, "日本", { matchCase: true, wholeWord: true })).toEqual([
      { start: 24, end: 26 },
    ]);
    const supplementaryLetter = "\u{10348}";
    expect(
      findFixedStringMatches(`cat${supplementaryLetter}`, "cat", {
        matchCase: true,
        wholeWord: true,
      }),
    ).toEqual([]);
    expect(
      findFixedStringMatches(`${supplementaryLetter}cat`, "cat", {
        matchCase: true,
        wholeWord: true,
      }),
    ).toEqual([]);
  });

  it("keeps an exact full result and marks only a leftover item truncated", () => {
    expect(takeSearchResults([["a", "b"]], 2, false)).toEqual({
      results: ["a", "b"],
      truncated: false,
    });
    expect(takeSearchResults([["a", "b"], ["c"]], 2, false)).toEqual({
      results: ["a", "b"],
      truncated: true,
    });
    expect(takeSearchResults([["a"]], 2, true)).toEqual({
      results: ["a"],
      truncated: true,
    });
  });

  it("treats regular-expression characters as literals", () => {
    expect(
      findFixedStringMatches("a+b aab a+b", "a+b", { matchCase: true, wholeWord: false }),
    ).toEqual([
      { start: 0, end: 3 },
      { start: 8, end: 11 },
    ]);
  });
});
