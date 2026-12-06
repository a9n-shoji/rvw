import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CODE_STACK_COMPACT_SHARE,
  CODE_STACK_COMPACT_SHARE_PERCENT,
  CODE_STACK_MIN_HEIGHT_PX,
  COLLAPSED_STACK_HEIGHT_PX,
  COMMENTS_STACK_COMPACT_SHARE,
  COMMENTS_STACK_COMPACT_SHARE_PERCENT,
  COMMENTS_STACK_MIN_HEIGHT_PX,
  sidebarStackStyle,
} from "../../src/web/sidebar-stack-bounds.js";

const stackCss = readFileSync(new URL("../../src/web/styles/main.css", import.meta.url), "utf8");
const stackRules = stackCss.slice(
  stackCss.indexOf(".sidebar-stack {"),
  stackCss.indexOf(".sidebar-stack-toggle {"),
);
const boundProperties = new Set(["min-height", "max-height", "height", "flex-basis"]);

function declarations(css: string): { property: string; value: string }[] {
  return [...css.matchAll(/([-\w]+)\s*:\s*([^;]+);/g)].map((match) => {
    const property = match[1];
    const value = match[2];
    if (property === undefined || value === undefined) throw new Error(match[0]);
    return { property, value: value.trim() };
  });
}

describe("sidebar stack bounds", () => {
  it("projects the shared bounds into the CSS variables the stylesheet reads", () => {
    expect(CODE_STACK_COMPACT_SHARE).toBe(CODE_STACK_COMPACT_SHARE_PERCENT / 100);
    expect(COMMENTS_STACK_COMPACT_SHARE).toBe(COMMENTS_STACK_COMPACT_SHARE_PERCENT / 100);
    expect(
      sidebarStackStyle(CODE_STACK_MIN_HEIGHT_PX, CODE_STACK_COMPACT_SHARE_PERCENT),
    ).toMatchObject({
      "--sidebar-stack-collapsed-height": `${COLLAPSED_STACK_HEIGHT_PX}px`,
      "--sidebar-stack-min-height": `${CODE_STACK_MIN_HEIGHT_PX}px`,
      "--sidebar-stack-compact-share": `${CODE_STACK_COMPACT_SHARE_PERCENT}%`,
    });
    expect(
      sidebarStackStyle(COMMENTS_STACK_MIN_HEIGHT_PX, COMMENTS_STACK_COMPACT_SHARE_PERCENT),
    ).toMatchObject({
      "--sidebar-stack-collapsed-height": `${COLLAPSED_STACK_HEIGHT_PX}px`,
      "--sidebar-stack-min-height": `${COMMENTS_STACK_MIN_HEIGHT_PX}px`,
      "--sidebar-stack-compact-share": `${COMMENTS_STACK_COMPACT_SHARE_PERCENT}%`,
    });
  });

  it("takes stack height and share only from those CSS variables", () => {
    const variables = new Set(
      Object.keys(sidebarStackStyle(CODE_STACK_MIN_HEIGHT_PX, CODE_STACK_COMPACT_SHARE_PERCENT)),
    );
    const bounds = declarations(stackRules).filter(
      (declaration) =>
        boundProperties.has(declaration.property) ||
        declaration.property.startsWith("--sidebar-stack-"),
    );
    expect(bounds.length).toBeGreaterThan(0);
    for (const { property, value } of bounds) {
      expect(property.startsWith("--sidebar-stack-"), property).toBe(false);
      const names = [...value.matchAll(/var\((--sidebar-stack-[a-z-]+)\)/g)].map(
        (match) => match[1],
      );
      expect(names.length, value).toBeGreaterThan(0);
      expect(
        names.every((name) => name !== undefined && variables.has(name)),
        value,
      ).toBe(true);
      const withoutSharedBounds = value.replace(/var\(--sidebar-stack-[a-z-]+\)/g, "");
      expect(withoutSharedBounds, value).not.toMatch(/\d/);
    }

    const screen = readFileSync(
      new URL("../../src/web/app/PullRequestReviewScreen.tsx", import.meta.url),
      "utf8",
    );
    expect(screen).toMatch(
      /sidebarStackStyle\(\s*CODE_STACK_MIN_HEIGHT_PX\s*,\s*CODE_STACK_COMPACT_SHARE_PERCENT/,
    );
    expect(screen).toMatch(
      /sidebarStackStyle\(\s*COMMENTS_STACK_MIN_HEIGHT_PX\s*,\s*COMMENTS_STACK_COMPACT_SHARE_PERCENT/,
    );
    expect(screen).not.toMatch(/sidebarStackStyle\(\s*\d/);
    expect(screen).not.toMatch(/--sidebar-stack-[a-z-]+\s*:\s*["']?\d/);
  });
});
