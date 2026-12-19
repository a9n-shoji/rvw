import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "../../src/shared/constants.js";

const rvwSkill = readFileSync("skills/rvw/SKILL.md", "utf8");
const watchSkill = readFileSync("skills/rvw-watch-comments/SKILL.md", "utf8");
const reviewComposeSkill = readFileSync("skills/rvw-review-compose/SKILL.md", "utf8");
const reviewComposeDescription = reviewComposeSkill.match(/^description: (.+)$/mu)?.[1] ?? "";
const reviewComposeOpenAi = readFileSync("skills/rvw-review-compose/agents/openai.yaml", "utf8");
const walkthroughSkill = readFileSync("skills/rvw-walkthrough/SKILL.md", "utf8");
const walkthroughOpenAi = readFileSync("skills/rvw-walkthrough/agents/openai.yaml", "utf8");
const reviewComposition = readFileSync(
  "skills/rvw-review-compose/references/review-composition.md",
  "utf8",
);
const walkthroughAuthoring = readFileSync(
  "skills/rvw-walkthrough/references/walkthrough-authoring.md",
  "utf8",
);

describe("bundled Skill code-reference guidance", () => {
  it("makes exact code evidence the default for concrete review outcomes", () => {
    expect(rvwSkill).toContain(
      "Use typed references by default whenever a post makes a concrete claim",
    );
    expect(rvwSkill).toContain("Apply the same code-evidence default to synchronized replies");
    expect(watchSkill).toContain("For every concrete claim about code behavior");
    expect(watchSkill).toMatch(
      /follow the code\s+evidence defaults above even though no commit was pushed/,
    );
    expect(rvwSkill).toMatch(
      /Route a Pull Request-wide\s+request for a reading composition to `rvw-review-compose`[\s\S]*one bounded explanation to\s+`rvw-walkthrough`/,
    );
  });

  it("carries typed references through the watcher worker result", () => {
    const outcomeExample = watchSkill.match(/"outcomes": \[[\s\S]*?\n {2}\]\n}/)?.[0];

    expect(outcomeExample).toBeDefined();
    expect(outcomeExample).toContain('"relatedCommitOid"');
    expect(outcomeExample).toContain('"references"');
    expect(outcomeExample).toContain('"pushStatus"');
    expect(outcomeExample).not.toContain('"commitOid"');
  });

  it("gates HTML preview authoring on capability and keeps visuals static", () => {
    expect(walkthroughSkill).toMatch(
      /Require only the operation capabilities the\s+task uses:[\s\S]*`walkthrough.read` for `get`[\s\S]*new publication does not/,
    );
    expect(walkthroughSkill).toContain("Require `walkthrough.htmlPreview`");
    expect(walkthroughSkill).toContain("Markdown or HTML `rvw-ref:` link");
    expect(walkthroughSkill).toContain(
      'use Markdown links in prose and `<a href="rvw-ref:<referenceId>">` links inside HTML previews',
    );
    expect(walkthroughAuthoring).toContain("```html-preview");
    expect(walkthroughAuthoring).toContain("Never add JavaScript");
    expect(walkthroughAuthoring).toContain("Both HTML fragments and standalone");
    expect(walkthroughAuthoring).toContain("rvw does not prescribe");
    expect(walkthroughAuthoring).toContain("--assets-dir");
    expect(walkthroughAuthoring).toContain("Put `<style>` directly inside");
    expect(walkthroughAuthoring).toContain("data-rvw-commentable");
    expect(walkthroughAuthoring).toContain("meaningful `aria-label`");
    expect(walkthroughAuthoring).toContain("repository root");
  });

  it("defaults meaningful behavior changes to a core Walkthrough without making it a fixed slot", () => {
    expect(reviewComposeSkill).toMatch(
      /For a meaningful behavior change, treat one core Walkthrough as the default[\s\S]*Omit it only when the behavior is so local[\s\S]*rebuttable default, not a mandatory slot/,
    );
    expect(reviewComposition).toContain(
      "For a meaningful behavior change, begin with a core Walkthrough as the default candidate.",
    );
    expect(reviewComposition).toMatch(/Omit it when\s+the relevant code is already clearer/);
  });
});

describe("rvw review composition contract", () => {
  it("allows direct code reading alone even for the whole PR", () => {
    expect(reviewComposeDescription).toContain("Pull Request or explicit review subject");
    expect(reviewComposeDescription).toContain("direct code reading");
    expect(reviewComposeDescription).toContain("overall review composition");
    expect(reviewComposeSkill).toContain("This Skill owns PR-wide composition");
    expect(reviewComposeSkill).toContain("minimizes the reviewer's total comprehension cost");
    expect(reviewComposeSkill).toContain("A whole Pull Request may need zero Walkthroughs");
    expect(reviewComposeSkill).toContain(
      "Direct the reviewer to code without creating an Artifact",
    );
    expect(reviewComposeSkill).toContain("Never require an overview Artifact");
    expect(reviewComposition).toContain("Direct reading alone can cover a whole Pull Request");
    expect(reviewComposition).toContain("give exact locations and the questions they answer");
    expect(reviewComposeOpenAi).toContain("Choose Walkthroughs or direct code reading");
    expect(reviewComposeOpenAi).toContain(
      "Produce Walkthroughs only when I explicitly request production",
    );
  });

  it("keeps recommendation read-only unless Artifact production is explicit", () => {
    expect(reviewComposeSkill).toMatch(
      /assess, recommend, plan, audit, or explain a\s+composition is read-only/,
    );
    expect(reviewComposeSkill).toMatch(
      /Invoke a producer for\s+Artifact creation or update\s+only when the user explicitly asks to create, publish, produce, or update\s+Artifacts/,
    );
    expect(reviewComposeSkill).toMatch(
      /Supplying an existing URI or discovering a candidate authorizes contextual reading, not an\s+update/,
    );
    expect(reviewComposeSkill).toMatch(
      /read-only, meaning that it\s+permits no Artifact mutation[\s\S]*matching producer may still perform its normal read\s+operation for an explicitly supplied existing URI/,
    );
    expect(reviewComposition).toContain("When intent is ambiguous, recommend without mutation");
    expect(reviewComposition).toContain("must not fabricate Artifact URIs");
  });

  it("lets an unavailable transport diagnostic override contextual URI reads", () => {
    expect(reviewComposeSkill).toMatch(
      /`selectedTransport` is `unavailable`[\s\S]*overrides the existing-URI read permission[\s\S]*explicitly supplied URI cannot be read/,
    );
    expect(reviewComposeSkill).toMatch(
      /source-only, unproduced briefs[\s\S]*did not evaluate the existing Artifact/,
    );
    expect(reviewComposition).toMatch(
      /contextual-read permission[\s\S]*transport preflight succeeds[\s\S]*diagnostic takes precedence/,
    );
  });

  it("keeps relationship questions in source-grounded HTML even without an execution sequence", () => {
    expect(reviewComposeSkill).toMatch(
      /relationship question[\s\S]*static HTML\s+table or diagram with nearby `rvw-ref:` links/,
    );
    expect(reviewComposition).toContain(
      "Link each action to its implementation, even outside the diff",
    );
    expect(walkthroughSkill).toMatch(/a table or\s+diagram can be the entire explanation/);
    expect(walkthroughSkill).toContain("No execution sequence is required");
    expect(walkthroughAuthoring).toContain("An import alone does not prove a runtime call");
    expect(walkthroughAuthoring).toContain("Never label an indirect dependency as direct");
    expect(walkthroughAuthoring).toMatch(/static HTML table[\s\S]*`rvw-ref:`/);
  });

  it("preflights the CLI protocol before delegating an Artifact operation", () => {
    for (const skill of [rvwSkill, watchSkill, walkthroughSkill, reviewComposeSkill]) {
      expect(skill).toContain("Require `protocolVersion` " + PROTOCOL_VERSION);
    }
    expect(reviewComposeSkill).toMatch(
      /Immediately\s+before every producer invocation, including contextual discovery or a current-value read, require\s+only the capabilities that invocation actually uses/,
    );
    expect(reviewComposeSkill).toContain(
      "A contextual read may happen before the composition is selected; creation",
    );
    expect(reviewComposeSkill).toContain(
      "and update capabilities are required only after selecting that operation",
    );
    expect(reviewComposition).toMatch(
      /Before each producer invocation, including this contextual read, require only the capability that\s+invocation uses/,
    );
  });

  it("rechecks the complete composition instead of maximizing Artifact count", () => {
    expect(reviewComposeSkill).toMatch(/Artifact count is not\s+a quality measure/);
    expect(reviewComposeSkill).toContain("detailed overlap, terminology drift");
    expect(reviewComposeSkill).toMatch(/missing\s+important boundaries/);
    expect(reviewComposeSkill).toContain("over-fragmentation");
    expect(reviewComposeSkill).toContain("cross-boundary risk");
    expect(reviewComposeSkill).toMatch(
      /Never delete any published Artifact,[\s\S]*normal deletion preview[\s\S]*explicit authorization/,
    );
    expect(reviewComposition).toContain("Count the joins between surfaces");
    expect(reviewComposition).toContain("state authority, lifecycle, async behavior");
    expect(reviewComposition).toContain("output or state produced on one side");
    expect(reviewComposeSkill).toContain("Do not dispatch producer handoffs as a batch");
    expect(reviewComposeSkill).toMatch(
      /After each producer result,[\s\S]*re-evaluate every unpublished brief/,
    );
    expect(reviewComposition).toMatch(
      /including a successful publication that refines a claim[\s\S]*remaining unpublished briefs/,
    );
  });

  it("keeps understanding units and briefs internal without a persistent Set model", () => {
    expect(reviewComposeSkill).toContain(
      "Candidate bounded understanding units are internal reasoning",
    );
    expect(reviewComposeSkill).toMatch(
      /The brief is temporary\s+authoring context[\s\S]*Do not add it to the rvw schema or public JSON/,
    );
    expect(reviewComposition).toContain("Use a flexible note, not a public form");
    expect(reviewComposition).toContain("The example below illustrates the handoff");
    expect(reviewComposition).toContain("as a coverage checklist for the Pull Request");
    expect(reviewComposeSkill).toContain("Do not create a Review Set");
    expect(reviewComposeSkill).toContain("database row, migration, CLI");
    expect(reviewComposeSkill).toContain("Do not publish a duplicate");
    expect(reviewComposeSkill).toContain("page through `walkthrough list`");
    expect(reviewComposition).toContain('"Slice" may be used as private shorthand');
  });

  it("discovers Walkthroughs through list and verifies candidates through get", () => {
    expect(walkthroughSkill).toContain("`walkthrough.list` for discovery");
    expect(walkthroughSkill).toContain("rvw walkthrough list <PULL_REQUEST> --json");
    expect(walkthroughSkill).toMatch(/`page\.hasMore` is true[\s\S]*first page/);
    expect(walkthroughSkill).toMatch(/title alone[\s\S]*`walkthrough get`/);
    expect(walkthroughSkill).toMatch(/Skip list when[\s\S]*exact URI/);
    expect(walkthroughSkill).toMatch(/same explanation subject[\s\S]*different bounded subject/);
    expect(walkthroughSkill).toMatch(
      /List and get are separate reads[\s\S]*Neither successful read\s+authorizes update or deletion/,
    );
    expect(reviewComposeSkill).toContain("`walkthrough.list` for Walkthrough discovery");
    expect(reviewComposeSkill).toMatch(/`hasMore` \/ `nextOffset`[\s\S]*`walkthrough get`/);
    expect(reviewComposeSkill).toMatch(/title alone[\s\S]*same subject/);
    expect(reviewComposition).toMatch(/`walkthrough list`[\s\S]*`walkthrough get`/);
    expect(reviewComposition).toContain("never SQLite, internal file paths, remembered URIs");
  });

  it("delegates to the Walkthrough producer through the current host", () => {
    expect(reviewComposeSkill).toMatch(/current\s+host's native Skill mechanism/);
    expect(reviewComposeSkill).toContain("`rvw-walkthrough` for one Walkthrough brief");
    expect(reviewComposeSkill).toContain("unavailable or disabled in the current session");
    expect(reviewComposeSkill).toContain("available Skill inventory");
    expect(reviewComposeSkill).toContain("Skill with the Skill tool");
    expect(reviewComposeSkill).toContain("load the full producer instructions");
    expect(reviewComposeSkill).toMatch(/stop before any\s+Artifact operation/);
    expect(reviewComposeSkill).not.toContain("$rvw-walkthrough");
  });

  it("keeps Walkthrough questions distinct and recomposes sequentially", () => {
    expect(reviewComposeSkill).toMatch(
      /verified facts and terminology it should share[\s\S]*which question or\s+explanation another surface already owns/,
    );
    expect(reviewComposition).toContain("diagramQuestion:");
    expect(reviewComposition).toContain("diagramCandidate:");
    expect(reviewComposition).toContain("doNotDuplicate:");
    expect(reviewComposeSkill).toContain("Do not dispatch producer handoffs as a batch");
    expect(reviewComposeSkill).toMatch(
      /After each producer result,[\s\S]*re-evaluate every unpublished brief/,
    );
    expect(reviewComposition).toContain("The reviewer can read explanations in any order");
  });

  it("reports reuse, exclusions, direct reading, and production failures", () => {
    expect(reviewComposeSkill).toContain("Reuse a still-valid same-subject Walkthrough");
    expect(reviewComposeSkill).toContain(
      "deliberate exclusions, and what remains for direct code reading",
    );
    expect(reviewComposeSkill).toContain("when production could not complete and why");
    expect(reviewComposeSkill).toContain("Never fabricate a URI");
  });

  it("separates authoring bounds from implementation claims to verify", () => {
    expect(reviewComposeSkill).toContain("authoring bounds separate from its claims-to-verify");
    expect(reviewComposeSkill).toMatch(
      /Pass the subject, review question, purpose or behavior boundary, scope, inclusions, exclusions, and\s+emphasis as authoring authority/,
    );
    expect(reviewComposeSkill).toMatch(
      /Pass `mustEstablish`, a suggested relationship, invariant,[\s\S]*claims to verify independently in committed source and tests/,
    );
    expect(reviewComposition).toContain("Authority over the question is not proof of its answer");
    expect(reviewComposition).toMatch(
      /`mustEstablish` means claims the producer must attempt to verify[\s\S]*not a list of facts the producer may assume or conclusions it must force/,
    );
    expect(reviewComposition).toMatch(
      /Verifying that an\s+anchor exists and its range is valid does not by itself verify the semantic claim/,
    );
  });
});

describe("rvw Walkthrough mental-model and diagram contract", () => {
  // These checks verify the published instructions, not reader comprehension.
  it("keeps the authoring defaults reachable from the producer", () => {
    expect(walkthroughSkill).toContain("(references/walkthrough-authoring.md)");
    expect(walkthroughAuthoring).toContain("defaults for choices that explicit instructions");
    expect(walkthroughOpenAi).toContain("builds understanding through concrete code");
  });

  it("uses a diagram as source-grounded explanation when prose creates reconstruction work", () => {
    expect(walkthroughAuthoring).toMatch(
      /Use Mermaid as a standard explanatory tool when several relationships, actors, states,[\s\S]*working\s+memory from prose/,
    );
    expect(walkthroughAuthoring).toMatch(
      /Rendering successfully proves only that the syntax is\s+accepted; every element and relation remains an authorial claim/,
    );
    expect(walkthroughAuthoring).toContain("Treat one diagram as one central question");
    expect(walkthroughAuthoring).toMatch(
      /do not front-load one architecture diagram containing every file, actor,\s+state, branch, and error/,
    );
    expect(walkthroughAuthoring).toMatch(
      /constant, wording change, or local condition is\s+clearer in a short sentence and exact code/,
    );
    expect(walkthroughAuthoring).toContain(
      "Do not restate the same explanation in prose and several diagrams",
    );
  });

  it("selects flow, state, and sequence notation by the question instead of defaulting to flowchart", () => {
    expect(walkthroughAuthoring).toMatch(
      /Use a `flowchart` when the question is which condition selects a branch,[\s\S]*Do not use one merely as a generic box-and-arrow/,
    );
    expect(walkthroughAuthoring).toMatch(
      /Use `stateDiagram-v2` when the question concerns the states of one identified subject,[\s\S]*Function\s+call order alone is not a state transition/,
    );
    expect(walkthroughAuthoring).toMatch(
      /Use a `sequenceDiagram` when the question concerns who calls or signals whom,[\s\S]*source statement order does not establish\s+asynchronous completion order/,
    );
    expect(walkthroughAuthoring).toMatch(
      /Different diagram types may appear in one Walkthrough when they answer different questions[\s\S]*Do not\s+repeat the same explanation/,
    );
    expect(walkthroughAuthoring).toContain("Do not default every visual question to a flowchart");
  });

  it("binds only supported node-like elements and grounds relation claims beside the diagram", () => {
    expect(walkthroughAuthoring).toMatch(
      /supported binding targets are\s+flowchart nodes, classDiagram classes, sequenceDiagram participants and actors, stateDiagram-v2 states,[\s\S]*architecture-beta services/,
    );
    expect(walkthroughAuthoring).toMatch(
      /Do not bind sequence messages, state transitions, ER relationships, architecture edges\/groups/,
    );
    expect(walkthroughAuthoring).toMatch(
      /participant or state binding does not prove the arrows connected\s+to it[\s\S]*nearby Markdown/,
    );
    expect(walkthroughAuthoring).toMatch(
      /multiple Mermaid fences reuse one source ID, every\s+match opens the same reference/,
    );
  });

  it("distinguishes source facts, tests, and lifecycle boundaries", () => {
    expect(walkthroughAuthoring).toMatch(
      /failure, retry, re-entry, cancellation,[\s\S]*state-update timing/,
    );
    expect(walkthroughAuthoring).toMatch(
      /a test exists; it was executed; that execution\s+passed; and the asserted property is generally guaranteed/,
    );
    expect(walkthroughAuthoring).toMatch(
      /distinguish stated intent, source-established fact,\s+necessary inference, and unknown intent or behavior/,
    );
  });
});

describe("single-Artifact producer composition boundary", () => {
  it("treats upstream authoring bounds as authority without expanding to the Pull Request", () => {
    expect(walkthroughSkill).toContain("at most one");
    expect(walkthroughSkill).toMatch(/subject,\s+review\s+question/);
    expect(walkthroughSkill).toContain("inclusions, exclusions");
    expect(walkthroughSkill).toContain("emphasis");
    expect(walkthroughSkill).toMatch(/Inspect broader Pull\s+Request context only/);
    expect(walkthroughSkill).toMatch(/Pull Request's\s+Artifact count/);
    expect(walkthroughSkill).toMatch(/publish\s+companion Artifacts/);
    expect(walkthroughSkill).toContain("Standalone");
    expect(walkthroughSkill).toMatch(
      /Do not broaden\s+the Walkthrough to cover the whole Pull Request/,
    );
  });

  it("independently verifies upstream claims instead of treating them as facts", () => {
    expect(walkthroughSkill).toContain("`mustEstablish`");
    expect(walkthroughSkill).toMatch(
      /claims? to verify independently\s+in committed source and tests/,
    );
    expect(walkthroughSkill).toMatch(
      /essential claim[\s\S]*unsupported or contradicted[\s\S]*do not\s+publish/,
    );
    expect(walkthroughSkill).toMatch(/report the conflict to the requester or upstream composer/);
    expect(walkthroughSkill).toContain("a valid path or line range alone does not prove");
    expect(walkthroughAuthoring).toContain(
      "Never treat the caller's conclusion as its own evidence",
    );
  });
});
