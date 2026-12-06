import type { CSSProperties } from "react";

export const COLLAPSED_STACK_HEIGHT_PX = 37;
export const CODE_STACK_MIN_HEIGHT_PX = 260;
export const CODE_STACK_COMPACT_SHARE_PERCENT = 58;
export const COMMENTS_STACK_MIN_HEIGHT_PX = 210;
export const COMMENTS_STACK_COMPACT_SHARE_PERCENT = 28;

export const CODE_STACK_COMPACT_SHARE = CODE_STACK_COMPACT_SHARE_PERCENT / 100;
export const COMMENTS_STACK_COMPACT_SHARE = COMMENTS_STACK_COMPACT_SHARE_PERCENT / 100;

export function sidebarStackStyle(minHeightPx: number, compactSharePercent: number): CSSProperties {
  return {
    "--sidebar-stack-collapsed-height": `${COLLAPSED_STACK_HEIGHT_PX}px`,
    "--sidebar-stack-min-height": `${minHeightPx}px`,
    "--sidebar-stack-compact-share": `${compactSharePercent}%`,
  } as CSSProperties;
}
