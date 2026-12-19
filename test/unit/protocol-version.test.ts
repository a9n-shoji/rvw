import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AGENT_SOCKET_PROTOCOL_VERSION } from "../../src/server/agent-socket.js";
import { PROTOCOL_VERSION } from "../../src/shared/constants.js";

const contractFiles = [
  {
    path: "docs/implementation-spec.md",
    pattern: (version: number) => `protocol versionは${version}とし`,
  },
  {
    path: "docs/cli-protocol.md",
    pattern: (version: number) => `# CLI protocol v${version}`,
  },
  {
    path: "skills/rvw/SKILL.md",
    pattern: (version: number) => `Require \`protocolVersion\` ${version}`,
  },
  {
    path: "skills/rvw-review-compose/SKILL.md",
    pattern: (version: number) => `Require \`protocolVersion\` ${version}`,
  },
  {
    path: "skills/rvw-walkthrough/SKILL.md",
    pattern: (version: number) => `Require \`protocolVersion\` ${version}`,
  },
  {
    path: "skills/rvw-watch-comments/SKILL.md",
    pattern: (version: number) => `Require \`protocolVersion\` ${version}`,
  },
];

describe("protocol version contract", () => {
  it.each(contractFiles)(
    "keeps $path aligned with the executable protocol",
    ({ path, pattern }) => {
      expect(readFileSync(path, "utf8")).toContain(pattern(PROTOCOL_VERSION));
    },
  );

  it("records the current public and private socket protocol versions as marked values", () => {
    const expected = {
      PROTOCOL_VERSION: String(PROTOCOL_VERSION),
      AGENT_SOCKET_PROTOCOL_VERSION: String(AGENT_SOCKET_PROTOCOL_VERSION),
    };
    const marker = /<!-- rvw-value:([A-Z0-9_]+) -->(\d+)<!-- \/rvw-value -->/g;
    for (const path of [
      "docs/implementation-spec.md",
      "docs/architecture.md",
      "docs/cli-protocol.md",
    ]) {
      const found = new Map<string, string[]>();
      for (const match of readFileSync(path, "utf8").matchAll(marker)) {
        const key = match[1];
        const value = match[2];
        if (key === undefined || value === undefined || !(key in expected)) continue;
        found.set(key, [...(found.get(key) ?? []), value]);
      }
      expect(found.get("PROTOCOL_VERSION"), path).toEqual([expected.PROTOCOL_VERSION]);
      expect(found.get("AGENT_SOCKET_PROTOCOL_VERSION"), path).toEqual([
        expected.AGENT_SOCKET_PROTOCOL_VERSION,
      ]);
    }
  });

  it("documents the complete additive watch-ownership capability", () => {
    const protocol = readFileSync("docs/cli-protocol.md", "utf8");
    const specification = readFileSync("docs/implementation-spec.md", "utf8");
    expect(protocol).toContain("comment.watchOwnership");
    expect(specification).toContain("comment.watchOwnership");
  });
});
