import type { SearchMatch, SearchOptions } from "./models.js";

const wordCharacter = /^[\p{L}\p{N}_]$/u;

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isWordCharacter(value: string | undefined): boolean {
  return value !== undefined && wordCharacter.test(value);
}

function codePointAt(text: string, index: number): string | undefined {
  if (index < 0 || index >= text.length) return undefined;
  const point = text.codePointAt(index);
  return point === undefined ? undefined : String.fromCodePoint(point);
}

/** The code point that ends at `index`, including a supplementary-plane pair. */
function codePointBefore(text: string, index: number): string | undefined {
  if (index <= 0 || index > text.length) return undefined;
  let unitIndex = index - 1;
  const unit = text.charCodeAt(unitIndex);
  if (unit >= 0xdc00 && unit <= 0xdfff && unitIndex > 0) {
    const lead = text.charCodeAt(unitIndex - 1);
    if (lead >= 0xd800 && lead <= 0xdbff) unitIndex -= 1;
  }
  return codePointAt(text, unitIndex);
}

/** A match is a whole word when neither edge sits between two word characters. */
export function isWholeWordMatch(text: string, start: number, end: number): boolean {
  const startsInsideWord =
    isWordCharacter(codePointBefore(text, start)) && isWordCharacter(codePointAt(text, start));
  const endsInsideWord =
    isWordCharacter(codePointBefore(text, end)) && isWordCharacter(codePointAt(text, end));
  return !startsInsideWord && !endsInsideWord;
}

export function findFixedStringMatches(
  text: string,
  query: string,
  options: SearchOptions,
): SearchMatch[] {
  if (query.length === 0) return [];
  const expression = new RegExp(escapeRegularExpression(query), options.matchCase ? "gu" : "giu");
  const matches: SearchMatch[] = [];
  for (const match of text.matchAll(expression)) {
    const start = match.index;
    const end = start + match[0].length;
    if (!options.wholeWord || isWholeWordMatch(text, start, end)) {
      matches.push({ start, end });
    }
  }
  return matches;
}

/** Keep earlier groups first. A full exact read is not truncated; a leftover item is. */
export function takeSearchResults<T>(
  groups: readonly (readonly T[])[],
  limit: number,
  truncated = false,
): { results: T[]; truncated: boolean } {
  const results: T[] = [];
  for (const group of groups) {
    for (const item of group) {
      if (results.length >= limit) return { results, truncated: true };
      results.push(item);
    }
  }
  return { results, truncated };
}
