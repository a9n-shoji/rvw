import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  STRUCTURE_NODE_HEIGHT,
  STRUCTURE_NODE_WIDTH,
} from "../../src/domain/structure-projection.js";

const css = readFileSync(new URL("../../src/web/styles/main.css", import.meta.url), "utf8");
const viewer = readFileSync(
  new URL("../../src/web/components/StructureViewer.tsx", import.meta.url),
  "utf8",
);

function structureNodeRule(source: string): string {
  const start = source.indexOf(".structure-node {");
  const end = source.indexOf("}", start);
  if (start < 0 || end < 0) throw new Error(".structure-node rule is missing");
  return source.slice(start, end + 1);
}

describe("structure node size", () => {
  it("sizes the node box from the projection constants", () => {
    const rule = structureNodeRule(css);
    const declarations = [...rule.matchAll(/(width|height)\s*:\s*([^;]+);/g)].map((match) => {
      const property = match[1];
      const value = match[2];
      if (property === undefined || value === undefined) throw new Error(match[0]);
      return { property, value: value.trim() };
    });
    expect(declarations).toEqual([
      { property: "width", value: "var(--structure-node-width)" },
      { property: "height", value: "var(--structure-node-height)" },
    ]);
    expect(viewer).toContain(`"--structure-node-width": \`\${STRUCTURE_NODE_WIDTH}px\``);
    expect(viewer).toContain(`"--structure-node-height": \`\${STRUCTURE_NODE_HEIGHT}px\``);
    expect(STRUCTURE_NODE_WIDTH).toBeGreaterThan(0);
    expect(STRUCTURE_NODE_HEIGHT).toBeGreaterThan(0);
  });
});
