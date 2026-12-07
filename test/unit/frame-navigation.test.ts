import { describe, expect, it, vi } from "vitest";
import {
  shouldScrollPreviewNavigation,
  subscribeFrameNavigation,
  type FrameNavigationTarget,
} from "../../src/web/frame-navigation.js";

function frame(): FrameNavigationTarget<{ ready: boolean }> & {
  contentDocument: { ready: boolean } | null;
  emitLoad(): void;
} {
  const listeners = new Set<() => void>();
  return {
    contentDocument: null,
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    emitLoad() {
      for (const listener of listeners) listener();
    },
  };
}

describe("frame navigation", () => {
  it("scrolls a navigation request once", () => {
    expect(shouldScrollPreviewNavigation(null, null)).toBe(false);
    expect(shouldScrollPreviewNavigation(null, 4)).toBe(true);
    expect(shouldScrollPreviewNavigation(4, 4)).toBe(false);
    expect(shouldScrollPreviewNavigation(4, 5)).toBe(true);
  });

  it("applies a line that arrives before the frame document loads", () => {
    const target = frame();
    const apply = vi.fn();
    const stop = subscribeFrameNavigation(target, apply);
    expect(apply).not.toHaveBeenCalled();

    target.contentDocument = { ready: true };
    target.emitLoad();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({ ready: true });
    stop();
    target.emitLoad();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("applies immediately when the frame document is already loaded", () => {
    const target = frame();
    target.contentDocument = { ready: true };
    const apply = vi.fn();
    const stop = subscribeFrameNavigation(target, apply);
    expect(apply).toHaveBeenCalledOnce();
    stop();
  });
});
