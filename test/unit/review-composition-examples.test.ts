import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import mermaid from "mermaid";
import { describe, expect, it } from "vitest";
import { walkthroughUpdateInputSchema } from "../../src/application/agent-command-schemas.js";
import { analyzeReferenceMarkdown } from "../../src/application/rvw-service.js";

const walkthroughPath = "docs/examples/walkthroughs/review-composition-verification-path.json";

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function expectReferenceExact(
  sourceOid: string,
  reference: { path: string; startLine: number | null; endLine: number | null },
): void {
  const source = execFileSync("git", ["show", `${sourceOid}:${reference.path}`], {
    encoding: "utf8",
  });
  const lineCount = source.endsWith("\n")
    ? source.split("\n").length - 1
    : source.split("\n").length;
  if (reference.startLine !== null && reference.endLine !== null) {
    expect(reference.startLine).toBeGreaterThanOrEqual(1);
    expect(reference.endLine).toBeLessThanOrEqual(lineCount);
  }
}

function expectCommittedSource(sourceOid: string): void {
  execFileSync("git", ["cat-file", "-e", `${sourceOid}^{commit}`], {
    stdio: "ignore",
  });
}

describe("review composition Walkthrough", () => {
  it("keeps every Walkthrough reference used, exact, and bound only to parsed elements", async () => {
    const walkthrough = walkthroughUpdateInputSchema.parse(readJson(walkthroughPath));
    expectCommittedSource(walkthrough.sourceOid);
    const analysis = analyzeReferenceMarkdown(walkthrough.body);
    const declaredIds = new Set(walkthrough.references.map((reference) => reference.id));
    const usedIds = new Set([
      ...analysis.referenceIds,
      ...Object.values(walkthrough.diagramBindings ?? {}),
    ]);

    expect(usedIds).toEqual(declaredIds);
    for (const [elementId, referenceId] of Object.entries(walkthrough.diagramBindings ?? {})) {
      expect(analysis.mermaidNodeIds.has(elementId)).toBe(true);
      expect(declaredIds.has(referenceId)).toBe(true);
    }
    for (const reference of walkthrough.references) {
      expectReferenceExact(walkthrough.sourceOid, reference);
    }

    const diagrams = [...walkthrough.body.matchAll(/```mermaid\n([\s\S]*?)\n```/gu)].map(
      (match) => match[1]!,
    );
    expect(diagrams).toHaveLength(1);
    expect(diagrams[0]).toMatch(/^sequenceDiagram/mu);
    expect(diagrams[0]!.match(/Composer->>WalkthroughProducer:/gu)).toHaveLength(1);
    expect(diagrams[0]).toContain(
      "WalkthroughProducer->>WalkthroughProducer: compare evidence with the bounded question",
    );
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    await expect(mermaid.parse(diagrams[0]!)).resolves.toMatchObject({ diagramType: "sequence" });
  });
});
describe("composition instruction comparison candidates", () => {
  const candidates = [
    "docs/examples/review-composition/runtime-handoff-before.json",
    "docs/examples/review-composition/runtime-handoff-after.json",
  ];

  it.each(candidates)("validates source and reference closure for %s", (file) => {
    const candidate = walkthroughUpdateInputSchema.parse(readJson(file));
    expectCommittedSource(candidate.sourceOid);
    expect(candidate.sourceOid).toBe("a2f016c5e90886cce769aa0990c6a05c7ce02ae9");
    const analysis = analyzeReferenceMarkdown(candidate.body);
    const declaredIds = new Set(candidate.references.map((reference) => reference.id));
    expect(
      new Set([...analysis.referenceIds, ...Object.values(candidate.diagramBindings ?? {})]),
    ).toEqual(declaredIds);
    for (const [elementId, referenceId] of Object.entries(candidate.diagramBindings ?? {})) {
      expect(analysis.mermaidNodeIds.has(elementId)).toBe(true);
      expect(declaredIds.has(referenceId)).toBe(true);
    }
    for (const reference of candidate.references) {
      expectReferenceExact(candidate.sourceOid, reference);
    }
  });
});
