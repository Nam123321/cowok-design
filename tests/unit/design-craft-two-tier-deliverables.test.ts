// @story 17.9
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deDeliverableCapsule,
  dePhaseRouter,
  dePromotePattern,
} from "../../packages/design-craft/engine/builder-tools.mjs";
import {
  handleJsonRpcRequest,
  listResourceDefinitions,
  listToolDefinitions,
  readResourceByUri,
  TOOL_INPUT_SCHEMAS,
} from "../../packages/design-craft/mcp/server.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");
const CLI_PATH = path.join(DESIGN_CRAFT_ROOT, "bin", "design-craft.mjs");

function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      cwd: DESIGN_CRAFT_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c) => (stderr += c.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function extractFrontmatter(raw: string): string {
  const clean = raw.replace(/^\uFEFF/, "");
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1] : "";
}

describe("Story 17.9 Slice 17.9B: 2-Tier 4+5 Living Specs, 3-Layer Trigger Router, Deliverable Capsules, Zero Auto-Promote & Constitution", () => {
  it("AC-04: cognitive-progressive.yaml v2.3.0 defines 2-tier 4+5 architecture, 01..09 aliases, NEW_DELIVERABLE & Zero Auto-Promote", () => {
    const flowYaml = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "flows/cognitive-progressive.yaml"),
      "utf8"
    );
    expect(flowYaml).toContain('version: "2.3.0"');
    expect(flowYaml).toContain("two-tier-4-plus-5");
    expect(flowYaml).toContain("PROJECT_CONTEXT.md");
    expect(flowYaml).toContain("BRAND_IDENTITY.md");
    expect(flowYaml).toContain("DESIGN_TOKENS.md");
    expect(flowYaml).toContain("PATTERN_LIBRARY.md");
    expect(flowYaml).toContain("BLUEPRINT.md");
    expect(flowYaml).toContain("SURFACE_SPECS.md");
    expect(flowYaml).toContain("DATA_CONTRACT.md");
    expect(flowYaml).toContain("CRAFT_AND_INTERACTION.md");
    expect(flowYaml).toContain("QA_AND_BINDING.md");
    expect(flowYaml).toContain("01_PRODUCT_BRIEF.md: PROJECT_CONTEXT.md");
    expect(flowYaml).toContain("09_QA_ACCEPTANCE.md: QA_AND_BINDING.md");
    expect(flowYaml).toContain("NEW_DELIVERABLE:");
    expect(flowYaml).toContain("phases: [0, 1, 2.4, 3, 4]");
    expect(flowYaml).toContain("zero_auto_promote: true");
  });

  it("AC-03: de-phase-router executes 3-Layer Deterministic Trigger Routing + Same-Kind Ambiguity Gate", () => {
    // Layer 1 (Explicit): newDeliverable / intentChip / explicit prompt -> NEW_DELIVERABLE, skips L2 if Brand CONFIRMED
    const explicitConfirmed = dePhaseRouter({
      newDeliverable: true,
      deliverableKind: "website",
      projectBrandStatus: "CONFIRMED",
      promptText: "Create marketing site for Tallyn CRM",
    });
    expect(explicitConfirmed.status).toBe("routed");
    expect(explicitConfirmed.triggerLayer).toBe(1);
    expect(explicitConfirmed.mode).toBe("NEW_DELIVERABLE");
    expect(explicitConfirmed.entryMode).toBe("NEW_DELIVERABLE");
    expect(explicitConfirmed.skipL2).toBe(true);
    expect(explicitConfirmed.skippedPhases).toEqual([2]);
    expect(explicitConfirmed.phasesToRun).toEqual([0, 1, 2.4, 3, 4]);

    const explicitUnconfirmed = dePhaseRouter({
      intentChip: "presentation-new",
      projectBrandStatus: "MISSING",
      promptText: "Create a pitch deck",
    });
    expect(explicitUnconfirmed.mode).toBe("NEW_DELIVERABLE");
    expect(explicitUnconfirmed.skipL2).toBe(false);
    expect(explicitUnconfirmed.phasesToRun).toEqual([0, 1, 2, 2.4, 2.5, 3, 4]);

    // Layer 2 (Context-Aware): different kind w/ Confirmed Brand -> NEW_DELIVERABLE skipping L2
    const diffKind = dePhaseRouter({
      activeDeliverable: { kind: "app", slug: "tallyn-app" },
      projectBrandStatus: "CONFIRMED",
      promptText: "Now build a landing website for B2B buyers",
    });
    expect(diffKind.status).toBe("routed");
    expect(diffKind.triggerLayer).toBe(2);
    expect(diffKind.mode).toBe("NEW_DELIVERABLE");
    expect(diffKind.detectedKind).toBe("website");
    expect(diffKind.skipL2).toBe(true);
    expect(diffKind.phasesToRun).toEqual([0, 1, 2.4, 3, 4]);

    // Layer 2: Quote / edit on active deliverable -> UPDATE_ACTIVE_DELIVERABLE
    const quoteEdit = dePhaseRouter({
      activeDeliverable: { kind: "deck", slug: "series-a-pitch" },
      projectBrandStatus: "CONFIRMED",
      promptText: '@[Quote] "ARR $1.2M" update Q3 revenue metric',
    }) as { status?: string; triggerLayer?: number; mode?: string; targetCapsule?: unknown };
    expect(quoteEdit.status).toBe("routed");
    expect(quoteEdit.triggerLayer).toBe(2);
    expect(quoteEdit.mode).toBe("UPDATE_ACTIVE_DELIVERABLE");
    expect(quoteEdit.targetCapsule).toEqual({ kind: "deck", slug: "series-a-pitch" });

    // Layer 2: Explicit pattern lock / promote -> PROMOTE_TO_PROJECT_T1
    const promoteRoute = dePhaseRouter({
      activeDeliverable: { kind: "website", slug: "tallyn-mkt" },
      projectBrandStatus: "CONFIRMED",
      promptText: "Promote this bento metric card to project standard",
    });
    expect(promoteRoute.status).toBe("routed");
    expect(promoteRoute.triggerLayer).toBe(2);
    expect(promoteRoute.mode).toBe("PROMOTE_TO_PROJECT_T1");
    expect(promoteRoute.directTool).toBe("de-promote-pattern");

    // Layer 3 (Same-Kind Ambiguity Gate): new .docx arriving while deck is active and prompt is ambiguous
    const ambiguousDocx = dePhaseRouter({
      activeDeliverable: { kind: "deck", slug: "series-a-pitch" },
      projectBrandStatus: "CONFIRMED",
      newAttachments: [{ name: "q4-board-review.docx", ext: ".docx" }],
      promptText: "Use this file for the board",
    });
    expect(ambiguousDocx.status).toBe("clarify_needed");
    expect(ambiguousDocx.triggerLayer).toBe(3);
    expect(ambiguousDocx.mode).toBe("AMBIGUOUS_SAME_KIND");
    expect(ambiguousDocx.clarification?.choices).toHaveLength(3);
    expect(ambiguousDocx.clarification?.choices[0]).toMatchObject({
      id: "create_new",
      recommended: true,
      action: "NEW_DELIVERABLE",
    });
    expect(ambiguousDocx.clarification?.choices.map((c: { id: string }) => c.id)).toEqual([
      "create_new",
      "update_active",
      "save_reference",
    ]);

    // Legacy compatibility preserved
    expect(dePhaseRouter({ prompt: "Nudge padding by 4px" }).entryMode).toBe("MICRO_POLISH");
    expect(dePhaseRouter({ entryMode: "GREENFIELD" }).phasesToRun).toEqual([0, 1, 2, 2.4, 2.5, 3, 4]);
    expect(() => dePhaseRouter({ entryMode: "BOGUS_MODE" })).toThrow(/Unknown entryMode/i);
  });

  it("AC-01 & AC-02: de-deliverable-capsule manages Tier-2 capsules, conditional DATA_CONTRACT.md, PROJECT_CONTEXT.md index & 1:1:1 bind_html", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-179-capsule-"));
    try {
      // App capsule always creates DATA_CONTRACT.md
      const appRes = deDeliverableCapsule(
        {
          action: "create",
          kind: "app",
          slug: "tallyn-app",
          title: "Tallyn CRM App",
          audience: "RevOps Managers",
          goal: "Manage pipeline & accounts",
        },
        { rootDir: tmpDir }
      );
      expect(appRes.ok).toBe(true);
      expect(appRes.capsule.kind).toBe("app");
      expect(appRes.capsule.revision).toBe(1);
      expect(
        fs.existsSync(path.join(tmpDir, ".cowok-design/deliverables/app/tallyn-app/DATA_CONTRACT.md"))
      ).toBe(true);

      // Deck without charts omits DATA_CONTRACT.md
      const deck1 = deDeliverableCapsule(
        {
          action: "create",
          kind: "deck",
          slug: "series-a-pitch",
          title: "Series A Pitch",
          audience: "Institutional Investors",
          goal: "Raise $12M Series A",
          sourceAttachmentIds: ["att_docx_series_a"],
        },
        { rootDir: tmpDir }
      );
      expect(deck1.ok).toBe(true);
      expect(
        fs.existsSync(path.join(tmpDir, ".cowok-design/deliverables/deck/series-a-pitch/BLUEPRINT.md"))
      ).toBe(true);
      expect(
        fs.existsSync(path.join(tmpDir, ".cowok-design/deliverables/deck/series-a-pitch/DATA_CONTRACT.md"))
      ).toBe(false);

      // Deck with charts includes DATA_CONTRACT.md
      const deck2 = deDeliverableCapsule(
        {
          action: "create",
          kind: "deck",
          slug: "q4-board-review",
          title: "Q4 Board Review",
          hasCharts: true,
          sourceAttachmentIds: ["att_docx_q4"],
        },
        { rootDir: tmpDir }
      );
      expect(
        fs.existsSync(path.join(tmpDir, ".cowok-design/deliverables/deck/q4-board-review/DATA_CONTRACT.md"))
      ).toBe(true);

      // Duplicate slug fails closed without overwrite
      expect(() =>
        deDeliverableCapsule(
          { action: "create", kind: "deck", slug: "q4-board-review" },
          { rootDir: tmpDir }
        )
      ).toThrow(/already exists/i);

      // List & Get
      const listed = deDeliverableCapsule({ action: "list", kind: "deck" }, { rootDir: tmpDir });
      expect(listed.count).toBe(2);
      expect((listed.capsules ?? []).map((c: { slug: string }) => c.slug)).toEqual([
        "q4-board-review",
        "series-a-pitch",
      ]);

      const fetched = deDeliverableCapsule(
        { action: "get", capsuleId: deck1.capsule.capsuleId },
        { rootDir: tmpDir }
      );
      expect(fetched.capsule.slug).toBe("series-a-pitch");
      expect(fetched.specFiles).toContain("BLUEPRINT.md");

      // bind_html updates artifact.json, QA_AND_BINDING.md, PROJECT_CONTEXT.md & enforces OCC
      expect(() =>
        deDeliverableCapsule(
          {
            action: "bind_html",
            kind: "deck",
            slug: "q4-board-review",
            htmlRelpath: "q4-board-review.html",
            expectedRevision: 99,
          },
          { rootDir: tmpDir }
        )
      ).toThrow(/revision conflict/i);

      const bound = deDeliverableCapsule(
        {
          action: "bind_html",
          kind: "deck",
          slug: "q4-board-review",
          htmlRelpath: "decks/q4-board-review.html",
          deckId: "deck_q4_123",
          expectedRevision: 1,
        },
        { rootDir: tmpDir }
      );
      expect(bound.capsule.revision).toBe(2);
      expect(bound.capsule.htmlRelpath).toBe("decks/q4-board-review.html");
      expect(bound.capsule.deckId).toBe("deck_q4_123");

      const projectContext = fs.readFileSync(
        path.join(tmpDir, ".cowok-design/specs/PROJECT_CONTEXT.md"),
        "utf8"
      );
      expect(projectContext).toContain("[app/tallyn-app]");
      expect(projectContext).toContain("[deck/series-a-pitch]");
      expect(projectContext).toContain("[deck/q4-board-review] Q4 Board Review");
      expect(projectContext).toContain("decks/q4-board-review.html");

      const qaBinding = fs.readFileSync(
        path.join(tmpDir, ".cowok-design/deliverables/deck/q4-board-review/QA_AND_BINDING.md"),
        "utf8"
      );
      expect(qaBinding).toContain("decks/q4-board-review.html");
      expect(qaBinding).toContain("deck_q4_123");

      // Path jail rejects traversal
      expect(() =>
        deDeliverableCapsule(
          { action: "create", kind: "deck", slug: "../escape" },
          { rootDir: tmpDir }
        )
      ).toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-01: de-promote-pattern enforces Zero Auto-Promote and manages Promoted Standards vs Collected Reference Library", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-179-pattern-"));
    try {
      // Zero Auto-Promote guard: collect cannot pass status=PROMOTED or enforcement=promoted
      expect(() =>
        dePromotePattern(
          {
            action: "collect",
            patternSlug: "glass-hero-prism",
            title: "Glass Hero Prism",
            enforcement: "promoted",
          },
          { rootDir: tmpDir }
        )
      ).toThrow(/Auto-collect cannot write PROMOTED/i);

      // Collect writes strictly to Collected Reference Library (Advisory)
      type PromotePatternResult = {
        ok: boolean;
        promotedCount: number;
        collectedCount: number;
        entry: { status: string; appliesTo: string[] | string } | null;
      };
      const collected = dePromotePattern(
        {
          action: "collect",
          patternSlug: "glass-hero-prism",
          title: "Glass Hero Prism",
          kindCategory: "fx_recipe",
          sourceCapsuleSlug: "tallyn-mkt",
          specExcerpt: "WebGL2 prism refraction opening stage",
        },
        { rootDir: tmpDir }
      ) as PromotePatternResult;
      expect(collected.ok).toBe(true);
      expect(collected.promotedCount).toBe(0);
      expect(collected.collectedCount).toBe(1);
      if (!collected.entry) throw new Error("expected collected.entry");
      expect(collected.entry.status).toBe("COLLECTED");

      const mdAfterCollect = fs.readFileSync(
        path.join(tmpDir, ".cowok-design/specs/PATTERN_LIBRARY.md"),
        "utf8"
      );
      const promotedSectionIdx = mdAfterCollect.indexOf("## Promoted Standards (Mandatory)");
      const collectedSectionIdx = mdAfterCollect.indexOf("## Collected Reference Library (Advisory)");
      const entryIdx = mdAfterCollect.indexOf("glass-hero-prism");
      expect(promotedSectionIdx).toBeGreaterThanOrEqual(0);
      expect(collectedSectionIdx).toBeGreaterThan(promotedSectionIdx);
      expect(entryIdx).toBeGreaterThan(collectedSectionIdx);

      // Human promote moves it to Promoted Standards (Mandatory) with applies_to
      const promoted = dePromotePattern(
        {
          action: "promote",
          patternSlug: "glass-hero-prism",
          appliesTo: ["website", "deck"],
          scopeType: "kind",
        },
        { rootDir: tmpDir }
      ) as PromotePatternResult;
      expect(promoted.promotedCount).toBe(1);
      expect(promoted.collectedCount).toBe(0);
      if (!promoted.entry) throw new Error("expected promoted.entry");
      expect(promoted.entry.status).toBe("PROMOTED");
      expect(promoted.entry.appliesTo).toEqual(["website", "deck"]);

      const mdAfterPromote = fs.readFileSync(
        path.join(tmpDir, ".cowok-design/specs/PATTERN_LIBRARY.md"),
        "utf8"
      );
      const promoIdx2 = mdAfterPromote.indexOf("## Promoted Standards (Mandatory)");
      const collIdx2 = mdAfterPromote.indexOf("## Collected Reference Library (Advisory)");
      const entryIdx2 = mdAfterPromote.indexOf("glass-hero-prism");
      expect(entryIdx2).toBeGreaterThan(promoIdx2);
      expect(entryIdx2).toBeLessThan(collIdx2);
      expect(mdAfterPromote).toContain("website, deck");

      // Demote moves back to Collected Reference Library
      const demoted = dePromotePattern(
        { action: "demote", patternSlug: "glass-hero-prism", targetEnforcement: "reference" },
        { rootDir: tmpDir }
      ) as PromotePatternResult;
      expect(demoted.promotedCount).toBe(0);
      expect(demoted.collectedCount).toBe(1);
      if (!demoted.entry) throw new Error("expected demoted.entry");
      expect(demoted.entry.status).toBe("COLLECTED");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-04: MCP server, CLI --new-deliverable, Lesson 23 (<=160 char description), 4+5 templates, 6 agents, 9 skills, AGENTS.md & DESIGN.md pass parity and packaging checks", async () => {
    // 1. MCP tool schemas & JSON-RPC roundtrip
    const toolNames = listToolDefinitions().map((t) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining(["de-deliverable-capsule", "de-promote-pattern"])
    );
    expect(TOOL_INPUT_SCHEMAS["de-deliverable-capsule"].additionalProperties).toBe(false);
    expect(TOOL_INPUT_SCHEMAS["de-promote-pattern"].additionalProperties).toBe(false);

    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-179-cli-"));
    try {
      // Seed confirmed Tier-1 brand
      fs.mkdirSync(path.join(tmpProj, ".cowok-design/specs"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpProj, ".cowok-design/specs/BRAND_IDENTITY.md"),
        "# Brand Identity\nBrand Status: CONFIRMED\n",
        "utf8"
      );

      // CLI --new-deliverable --kind deck --slug q4-board-review
      const cliRes = await runCli([
        "--new-deliverable",
        "--kind",
        "deck",
        "--slug",
        "q4-board-review",
        "--title",
        "Q4 Board Review",
        "--dir",
        tmpProj,
      ]);
      expect(cliRes.code).toBe(0);
      const cliJson = JSON.parse(cliRes.stdout);
      expect(cliJson.ok).toBe(true);
      expect(cliJson.router.mode).toBe("NEW_DELIVERABLE");
      expect(cliJson.router.skipL2).toBe(true);
      expect(cliJson.router.phasesToRun).toEqual([0, 1, 2.4, 3, 4]);
      expect(cliJson.capsule.kind).toBe("deck");
      expect(cliJson.capsule.slug).toBe("q4-board-review");

      // MCP resources/list & resources/read on Tier-2 capsule + Tier-1 alias fallback
      const resources = listResourceDefinitions({ rootDir: tmpProj });
      expect(
        resources.some(
          (r) =>
            r.uri === "cowok://projects/current/deliverables/deck/q4-board-review/BLUEPRINT.md"
        )
      ).toBe(true);
      const blueprintRead = readResourceByUri(
        "cowok://projects/current/deliverables/deck/q4-board-review/BLUEPRINT.md",
        { rootDir: tmpProj }
      );
      expect(blueprintRead.contents[0].text).toContain("Q4 Board Review");

      const aliasRead = readResourceByUri("cowok://projects/current/specs/02_BRAND_IDENTITY.md", {
        rootDir: tmpProj,
      });
      expect(aliasRead.contents[0].text).toContain("CONFIRMED");

      // MCP JSON-RPC call to de-promote-pattern
      const mcpResp = handleJsonRpcRequest(
        {
          jsonrpc: "2.0",
          id: 91,
          method: "tools/call",
          params: {
            name: "de-promote-pattern",
            arguments: {
              action: "collect",
              patternSlug: "kpi-metric-line",
              title: "KPI Metric Line",
              appliesTo: "app",
            },
          },
        },
        { rootDir: tmpProj }
      );
      expect(mcpResp?.result?.isError).toBe(false);
    } finally {
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }

    // 2. Lesson 23 frontmatter description <= 160 chars & lessons/index.json count: 23
    const lesson23Raw = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "lessons/23-two-tier-deliverable-specs-and-docx-intake.md"),
      "utf8"
    );
    const fm = extractFrontmatter(lesson23Raw);
    const descMatch = fm.match(/^description:\s*["']?([^"'\r\n]+)["']?/m);
    expect(descMatch).toBeTruthy();
    expect(descMatch![1].trim().length).toBeLessThanOrEqual(160);

    const lessonsIndex = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "lessons/index.json"), "utf8")
    );
    expect(lessonsIndex.count).toBeGreaterThanOrEqual(24);
    expect(lessonsIndex.lessons.length).toBeGreaterThanOrEqual(24);

    // 3. All 9 unnumbered canonical templates + all 9 legacy 01..09_*.md templates present
    const templatesDir = path.join(DESIGN_CRAFT_ROOT, "templates/specs");
    for (const file of [
      "PROJECT_CONTEXT.md",
      "BRAND_IDENTITY.md",
      "DESIGN_TOKENS.md",
      "PATTERN_LIBRARY.md",
      "BLUEPRINT.md",
      "SURFACE_SPECS.md",
      "DATA_CONTRACT.md",
      "CRAFT_AND_INTERACTION.md",
      "QA_AND_BINDING.md",
      "01_PRODUCT_BRIEF.md",
      "02_BRAND_IDENTITY.md",
      "03_UX_FLOW.md",
      "04_DESIGN_TOKENS.md",
      "05_SCREEN_SPECS.md",
      "06_DATA_CONTRACT.md",
      "07_COMPONENT_REGISTRY.md",
      "08_INTERACTION_STATES.md",
      "09_QA_ACCEPTANCE.md",
    ]) {
      expect(fs.existsSync(path.join(templatesDir, file)), `Missing template ${file}`).toBe(true);
    }

    // 4. AGENTS.md & DESIGN.md constitutional sync
    const agentsMd = fs.readFileSync(path.join(REPO_ROOT, "AGENTS.md"), "utf8");
    const constitutionParts = [agentsMd];
    for (const rel of [
      ".iwish/references/project-agents-constitution.md",
      "specs/PROJECT_CONSTITUTION.md",
    ]) {
      const abs = path.join(REPO_ROOT, ...rel.split("/"));
      if (fs.existsSync(abs)) {
        expect(agentsMd).toContain(rel);
        constitutionParts.push(fs.readFileSync(abs, "utf8"));
      }
    }
    const agentsConstitution = constitutionParts.join("\n");
    expect(agentsConstitution).toContain("PROJECT_CONTEXT.md");
    expect(agentsConstitution).toContain("PATTERN_LIBRARY.md");
    expect(agentsConstitution).toContain(".cowok-design/deliverables/<kind>/<slug>/");
    expect(agentsConstitution).toContain("## 2. Skill Quarantine Fence");
    expect(agentsConstitution).toContain("14. `.agent/skills/ui-ux-pro-max`");
    expect(agentsConstitution).toContain("## 3. Core Engineering Invariants");

    const designMd = fs.readFileSync(path.join(REPO_ROOT, "DESIGN.md"), "utf8");
    expect(designMd).toContain("✦ Ấn phẩm mới ▾");
    expect(designMd).toContain("Smart Session Creation");
    expect(designMd).toContain("Xem kịch bản (Blueprint)");
    expect(designMd).toContain("ProjectSyncReviewModal");
    expect(designMd).toContain("UxPatternLockPopover");

    // 5. Dual-repo packaging verifier (--skip-git-tracked)
    const pkgVerifier = await import("../../scripts/verify-github-repo-packaging.mjs");
    const cowokReport = pkgVerifier.verifyCowokDesignPackaging(REPO_ROOT, { skipGitTracked: true });
    expect(cowokReport.violations).toEqual([]);
    expect(cowokReport.ok).toBe(true);

    const dcReport = pkgVerifier.verifyDesignCraftPackaging(DESIGN_CRAFT_ROOT, {
      requireMultiHostManifests: false,
    });
    expect(dcReport.violations).toEqual([]);
    expect(dcReport.ok).toBe(true);
  });
});
