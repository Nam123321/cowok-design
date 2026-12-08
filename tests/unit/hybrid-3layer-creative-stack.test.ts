import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  deCatalogLookup,
  deDeliverableCapsule,
  deDesignLoopTool,
} from "../../packages/design-craft/engine/builder-tools.mjs";
import { executeMcpTool, listToolDefinitions } from "../../packages/design-craft/mcp/server.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Hybrid 3-Layer Creative Stack", () => {
  it("1. Expands reference-archetypes.json into a Multi-Disciplinary Aesthetic Atlas while keeping legacy compatibility", () => {
    const atlas = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/reference-archetypes.json"), "utf8")
    );
    expect(atlas.schemaVersion).toBe("1.1");
    expect(Array.isArray(atlas.archetypes)).toBe(true);
    expect(atlas.archetypes.length).toBeGreaterThanOrEqual(10);

    // Legacy fallback contract: index 0 MUST remain linear-precision, followed by stripe/editorial/keynote
    expect(atlas.archetypes[0].id).toBe("linear-precision");
    const ids = atlas.archetypes.map((a: { id: string }) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "linear-precision",
        "stripe-editorial",
        "editorial-warm-studio",
        "executive-keynote-16-9",
        "atmospheric-observatory",
        "editorial-photo-monograph",
        "tactile-industrial-instrument",
        "museum-exhibition-gallery",
        "swiss-data-journalism",
        "generative-kinetic-studio",
      ])
    );

    expect(Array.isArray(atlas.inspirationSources)).toBe(true);
    expect(atlas.inspirationSources.length).toBeGreaterThanOrEqual(6);
    for (const src of atlas.inspirationSources) {
      expect(typeof src.id).toBe("string");
      expect(typeof src.url).toBe("string");
      expect(typeof src.focus).toBe("string");
      expect(typeof src.licenseNote).toBe("string");
    }
  });

  it("2. Provides 8 domain-agnostic MIT craft micro-recipes in craft-recipes.json covering environment-motion and optical-surface", () => {
    const recipes = JSON.parse(
      fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/craft-recipes.json"), "utf8")
    );
    expect(recipes.license).toBe("MIT");
    expect(Array.isArray(recipes.items)).toBe(true);
    expect(recipes.items.length).toBeGreaterThanOrEqual(8);

    const families = new Set<string>();
    for (const item of recipes.items) {
      expect(typeof item.id).toBe("string");
      expect(typeof item.family).toBe("string");
      expect(typeof item.medium).toBe("string");
      expect(typeof item.solvesCliche).toBe("string");
      expect(typeof item.artPrinciple).toBe("string");
      expect(typeof item.composableSnippet).toBe("string");
      expect(typeof item.rejectedDefault).toBe("string");
      families.add(item.family);
    }
    expect(families.has("environment-motion")).toBe(true);
    expect(families.has("optical-surface")).toBe(true);
  });

  it("3. Wires craft-recipes and visual state critique parameters into de-catalog-lookup and MCP tool schemas", () => {
    const craftRes = deCatalogLookup({ catalog: "craft-recipes", query: "anisotropic" });
    expect(craftRes.items.some((item: { id: string }) => item.id === "anisotropic-crystalline-edge")).toBe(true);

    const refRes = deCatalogLookup({ catalog: "reference-archetypes", query: "observatory" });
    expect(refRes.items.some((item: { id: string }) => item.id === "atmospheric-observatory")).toBe(true);

    const srcRes = deCatalogLookup({ catalog: "reference-archetypes", query: "codrops" });
    expect(srcRes.items.some((item: { id: string; kind?: string }) => item.id === "codrops" && item.kind === "inspiration-source")).toBe(true);

    const tools = listToolDefinitions();
    const lookupTool = tools.find((t) => t.name === "de-catalog-lookup");
    expect(lookupTool?.inputSchema?.properties?.catalog?.enum).toContain("craft-recipes");

    for (const toolName of ["de-design-loop", "de_design_loop"]) {
      const loopTool = tools.find((t) => t.name === toolName);
      const loopProps = Object.keys(loopTool?.inputSchema?.properties ?? {});
      expect(loopProps).toEqual(
        expect.arrayContaining(["requiredVisualStates", "visualStatesReviewed", "artDirectionCritique"])
      );
    }
  });

  it("4. Populates 3-Layer Kinetic Scene Map, Per-Effect Craft Recipes, and Rejected Clichés in Tier-2 CRAFT_AND_INTERACTION.md", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "craft-capsule-"));
    tempDirs.push(tmpRoot);

    const created = deDeliverableCapsule(
      {
        action: "create",
        kind: "website",
        slug: "polar-gallery",
        title: "Polar Observatory Gallery",
      },
      { rootDir: tmpRoot }
    );
    expect(created.ok).toBe(true);

    const craftPath = path.join(tmpRoot, ".cowok-design/deliverables/website/polar-gallery/CRAFT_AND_INTERACTION.md");
    const content = fs.readFileSync(craftPath, "utf8");
    expect(content).toContain("Capsule ID:");
    expect(content).toContain("3-Layer Kinetic Scene Map");
    expect(content).toContain("Per-Effect Craft Recipes");
    expect(content).toContain("Rejected Clichés");
    expect(content).toContain("Visual State Critique States");

    const appCreated = deDeliverableCapsule(
      {
        action: "create",
        kind: "app",
        slug: "ops-console",
        title: "Operations Console",
      },
      { rootDir: tmpRoot }
    );
    expect(appCreated.ok).toBe(true);
    const appCraft = fs.readFileSync(
      path.join(tmpRoot, ".cowok-design/deliverables/app/ops-console/CRAFT_AND_INTERACTION.md"),
      "utf8"
    );
    expect(appCraft).toContain("DEFAULT | LOADING | EMPTY | ERROR");
  });

  it("5. Enforces requiredVisualStates in de-design-loop while preserving backward compatibility when omitted", async () => {
    const tmpWithStates = fs.mkdtempSync(path.join(os.tmpdir(), "design-loop-states-"));
    tempDirs.push(tmpWithStates);

    const initRes = deDesignLoopTool(
      {
        action: "init",
        projectName: "Kinetic Showcase",
        maxIterations: 3,
        minScore: 8.5,
        requiredVisualStates: ["ambient-t0", "ambient-t1", "crystal-mode"],
      },
      { rootDir: tmpWithStates }
    );
    expect(initRes.ok).toBe(true);
    expect(initRes.qualityBar.requiredVisualStates).toEqual(["ambient-t0", "ambient-t1", "crystal-mode"]);

    const round1 = deDesignLoopTool(
      {
        action: "record",
        metrics: { score: 9.2 },
        visualStatesReviewed: ["ambient-t0", "ambient-t1"],
        artDirectionCritique: "Backdrop motion verified across t0/t1 frames; crystal-mode screenshot still pending.",
        issues: [],
      },
      { rootDir: tmpWithStates }
    ) as { decision?: string; missingVisualStates?: string[] };
    expect(round1.decision).toBe("ITERATE");
    expect(round1.missingVisualStates).toEqual(["crystal-mode"]);

    const round2 = deDesignLoopTool(
      {
        action: "record",
        metrics: { score: 9.3 },
        visualStatesReviewed: ["crystal-mode"],
        artDirectionCritique: "Anisotropic crystal ridges and rim light verified cleanly.",
        issues: [],
      },
      { rootDir: tmpWithStates }
    ) as { decision?: string; missingVisualStates?: string[] };
    expect(round2.decision).toBe("ACCEPT");
    expect(round2.missingVisualStates).toEqual([]);

    // Implicit critique-only call must route to record (never wipe existing loop state with init)
    const tmpImplicit = fs.mkdtempSync(path.join(os.tmpdir(), "design-loop-implicit-"));
    tempDirs.push(tmpImplicit);
    await executeMcpTool(
      "de_design_loop",
      {
        action: "init",
        projectName: "Critique Loop",
        maxIterations: 2,
        requiredVisualStates: ["ambient-t0", "ambient-t1"],
      },
      { rootDir: tmpImplicit }
    );
    const implicitRecord = (await executeMcpTool(
      "de_design_loop",
      {
        visualStatesReviewed: ["ambient-t0"],
        artDirectionCritique: "Captured t0 frame only.",
      },
      { rootDir: tmpImplicit }
    )) as {
      action?: string;
      decision?: string;
      missingVisualStates?: string[];
      qualityBar?: { requiredVisualStates?: string[] };
    };
    expect(implicitRecord.action).toBe("record");
    expect(implicitRecord.decision).toBe("ITERATE");
    expect(implicitRecord.missingVisualStates).toEqual(["ambient-t1"]);
    expect(implicitRecord.qualityBar?.requiredVisualStates).toEqual(["ambient-t0", "ambient-t1"]);

    const statusOut = deDesignLoopTool({ action: "status" }, { rootDir: tmpImplicit }) as {
      missingVisualStates?: string[];
      decision?: string;
    };
    expect(statusOut.missingVisualStates).toEqual(["ambient-t1"]);

    // Max iterations halt persists cleanly and leaves regressionDetected boolean
    deDesignLoopTool({ action: "record", metrics: { score: 7.0 }, issues: [] }, { rootDir: tmpImplicit });
    const halted = deDesignLoopTool(
      { action: "record", metrics: { score: 7.2 }, issues: [] },
      { rootDir: tmpImplicit }
    ) as { decision?: string; regressionDetected?: boolean };
    expect(halted.decision).toBe("HALT_MAX_ITERATIONS");
    expect(halted.regressionDetected).toBe(false);
    expect(deDesignLoopTool({ action: "status" }, { rootDir: tmpImplicit }).decision).toBe("HALTED_MAX_ITERATIONS");

    // Backward compatibility when requiredVisualStates is omitted
    const tmpLegacy = fs.mkdtempSync(path.join(os.tmpdir(), "design-loop-legacy-"));
    tempDirs.push(tmpLegacy);
    deDesignLoopTool({ action: "init", projectName: "Legacy App" }, { rootDir: tmpLegacy });
    const legacyRound = deDesignLoopTool(
      { action: "record", metrics: { score: 9.0 }, issues: [] },
      { rootDir: tmpLegacy }
    ) as { decision?: string; missingVisualStates?: string[] };
    expect(legacyRound.decision).toBe("ACCEPT");
    expect(legacyRound.missingVisualStates).toEqual([]);
  });

  it("6. Keeps playbooks and lessons domain-agnostic with zero hardcoded Waterline fixture tokens", () => {
    const filesToCheck = [
      "skills/creative-direction/SKILL.md",
      "skills/surface-shader-fx/SKILL.md",
      "lessons/14-creative-direction-and-anti-template-craft.md",
      "lessons/22-bounded-visual-design-loop-and-live-verify.md",
      "catalogs/craft-recipes.json",
      "catalogs/reference-archetypes.json",
      "templates/specs/CRAFT_AND_INTERACTION.md",
      "templates/specs/08_INTERACTION_STATES.md",
      "engine/builder-tools.mjs",
      "engine/live-verify.mjs",
      "mcp/server.mjs",
    ];
    for (const rel of filesToCheck) {
      const text = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, rel), "utf8").toLowerCase();
      expect(text).not.toContain("waterline");
      expect(text).not.toContain("sail.webp");
      expect(text).not.toContain("silver-lake");
    }

    const creativeSkill = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "skills/creative-direction/SKILL.md"),
      "utf8"
    );
    expect(creativeSkill).toContain("3-Layer Kinetic & Depth Scene Map");
    expect(creativeSkill).toContain("craft-recipes.json");
    expect(creativeSkill).toContain("Rejected Clichés");
  });
});
