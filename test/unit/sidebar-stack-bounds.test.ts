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

describe("sidebar stack bounds", () => {
  it("writes the drag bounds into the CSS variables the stylesheet consumes", () => {
    expect(CODE_STACK_COMPACT_SHARE).toBe(CODE_STACK_COMPACT_SHARE_PERCENT / 100);
    expect(COMMENTS_STACK_COMPACT_SHARE).toBe(COMMENTS_STACK_COMPACT_SHARE_PERCENT / 100);
    expect(CODE_STACK_COMPACT_SHARE).toBe(0.58);
    expect(COMMENTS_STACK_COMPACT_SHARE).toBe(0.28);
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
      "--sidebar-stack-min-height": `${COMMENTS_STACK_MIN_HEIGHT_PX}px`,
      "--sidebar-stack-compact-share": `${COMMENTS_STACK_COMPACT_SHARE_PERCENT}%`,
    });
  });

  it("keeps the stylesheet free of a second copy of those lengths", () => {
    expect(stackRules).toContain("var(--sidebar-stack-collapsed-height)");
    expect(stackRules).toContain("var(--sidebar-stack-min-height)");
    expect(stackRules).toContain("var(--sidebar-stack-compact-share)");
    expect(stackRules).not.toMatch(/\b(?:37|102|210|260)px\b/);
    expect(stackRules).not.toMatch(/\b(?:25|28|58)%/);
    const screen = readFileSync(
      new URL("../../src/web/app/PullRequestReviewScreen.tsx", import.meta.url),
      "utf8",
    );
    expect(screen).toMatch(/sidebarStackStyle\(\s*CODE_STACK_MIN_HEIGHT_PX/);
    expect(screen).toMatch(/sidebarStackStyle\(\s*COMMENTS_STACK_MIN_HEIGHT_PX/);
  });
});
