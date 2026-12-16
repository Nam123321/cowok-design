// @story 17.8
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { dePhaseRouter } from "../../packages/design-craft/engine/builder-tools.mjs";
import {
  PROHIBITED_PORTS,
  detect3dAndRuntime,
  initDesignLoop,
  prepMediaManifest,
  recordDesignLoopIteration,
  servePreview,
} from "../../packages/design-craft/engine/live-verify.mjs";
import { qcLiveMotion } from "../../packages/design-craft/engine/qc-tools.mjs";
import { executeMcpTool, handleJsonRpcRequest, listToolDefinitions } from "../../packages/design-craft/mcp/server.mjs";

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

describe("Story 17.8 Slice 17.8A: L1 Narrative Blueprint, L2.4 Media Intake, Live Verify, Bounded Design Loop & 12-Preset WebGL2 Catalog", () => {
  it("AC-01: upgrades cognitive-progressive.yaml with L1 Content Blueprint, L2.4 HITL Media Intake, Bounded Design Loop & SSOT links", () => {
    const flowYaml = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "flows/cognitive-progressive.yaml"), "utf8");
    expect(flowYaml).toContain("id: L1");
    expect(flowYaml).toContain("Content, IA & Narrative Blueprint, Flow & Sketch");
    expect(flowYaml).toContain("archify-diagram");
    expect(flowYaml).toContain("05_SCREEN_SPECS.md");
    expect(flowYaml).toContain("06_DATA_CONTRACT.md");
    expect(flowYaml).toContain("GATE_1_CONTENT_AND_FLOW");

    expect(flowYaml).toContain("id: L2.4");
    expect(flowYaml).toContain("index: 2.4");
    expect(flowYaml).toContain("HITL Media Asset Intake Gate");
    expect(flowYaml).toContain("Unified Inline Ask");
    expect(flowYaml).toContain("media-manifest.json");
    expect(flowYaml).toContain("phases: [0, 1, 2, 2.4, 2.5, 3, 4]");
    expect(flowYaml).toContain("phases: [1, 2.4, 2.5, 3, 4]");
    expect(flowYaml).toContain("phases: [2, 2.4, 2.5, 3, 4]");

    expect(flowYaml).toContain("GATE_2_BRAND_AND_CREATIVE");
    expect(flowYaml).toContain("motion-spine.json");
    expect(flowYaml).toContain("Wave 1.5 Visual Stop-Gate");

    expect(flowYaml).toContain("bounded_design_loop:");
    expect(flowYaml).toContain("max_iterations: 3");
    expect(flowYaml).toContain("QUALITY_BAR.json");
    expect(flowYaml).toContain("ISSUES.json");
    expect(flowYaml).toContain("LOOP_STATE.json");

    expect(flowYaml).toContain("GATE_3_APPROVE_V1");
    expect(flowYaml).toContain("Make It Your Own");
    expect(flowYaml).toContain("optional-packs/3d-shader");
    expect(flowYaml).toContain("catalogs/surface-fx-uniforms.json");
    expect(flowYaml).toContain("de-detect-3d");
    expect(flowYaml).toContain("de-prep-media");

    const greenfield = dePhaseRouter({ entryMode: "GREENFIELD" });
    expect(greenfield.phasesToRun).toEqual([0, 1, 2, 2.4, 2.5, 3, 4]);
    expect(greenfield.pendingHitlGate).toBe("GATE_1_CONTENT_AND_FLOW");
    expect(dePhaseRouter({ entryMode: "DECK_FROM_APP" }).phasesToRun).toEqual([0, 1, 2, 2.4, 2.5, 3, 4]);
  });

  it("AC-02: prepMediaManifest normalizes focalAnchor, writes media-manifest.json & enforces photorealism boundary", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-178-media-"));
    try {
      const okRes = prepMediaManifest(
        {
          project: "aurora-studio",
          slots: [
            {
              slotId: "hero-optical",
              kind: "optical-layers",
              provenance: "procedural-code",
              assetPath: ".cowok-design/spine/assets/optical-depth.webp",
              width: 1600,
              height: 900,
              focalAnchor: { x: 0.42, y: 0.5, r: 0.3 },
            },
            {
              slotId: "founder-portrait",
              kind: "photorealistic-human",
              provenance: "user-supplied",
              assetPath: "assets/founder.webp",
              focalAnchor: { x: 0.5, y: 0.35, radius: 0.2 },
            },
          ],
        },
        { rootDir: tmpDir }
      );
      expect(okRes.ok).toBe(true);
      expect(okRes.slotCount).toBe(2);
      expect(okRes.manifest.slots[0].focalAnchor).toEqual({ x: 0.42, y: 0.5, radius: 0.3 });
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/media-manifest.json"))).toBe(true);

      // prepMediaManifest ALWAYS rejects traversal, backslash, URL schemes, drive letters, UNC & leading '/' even without ctx.rootDir
      for (const badAssetPath of [
        "../secret.png",
        "assets\\hero.png",
        "https://evil.example/a.png",
        "C:\\temp\\a.png",
        "\\\\server\\share\\a.png",
        "/etc/passwd",
      ]) {
        expect(() =>
          prepMediaManifest({
            project: "aurora-studio",
            slots: [{ slotId: "bad-path", kind: "optical-layers", provenance: "procedural-code", assetPath: badAssetPath }],
          })
        ).toThrow();
      }

      // Photorealism boundary violation via MCP de_prep_media
      const badResp = handleJsonRpcRequest(
        {
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: {
            name: "de_prep_media",
            arguments: {
              project: "aurora-studio",
              slots: [
                {
                  slotId: "bad-portrait",
                  kind: "photorealistic-human",
                  provenance: "procedural-code",
                  assetPath: "assets/pil-face.png",
                },
              ],
            },
          },
        },
        { rootDir: tmpDir }
      );
      expect(badResp?.result?.isError).toBe(true);
      const badPayload = JSON.parse(badResp?.result?.content[0]?.text ?? "{}");
      expect(badPayload.errorCode).toBe("PHOTOREALISM_BOUNDARY_VIOLATION");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-03a: detect3dAndRuntime classifies 2D, inline WebGL, and HTTP 3D/ESM bundles; servePreview skips Prohibited Ports", async () => {
    const plain = detect3dAndRuntime({ html: "<html><body><h1>Static Card</h1></body></html>" });
    expect(plain.has3dFx).toBe(false);
    expect(plain.requiresLocalHttp).toBe(false);
    expect(plain.modeHint).toBe("inline-2d");

    const webglInline = detect3dAndRuntime({
      html: `<canvas id="c"></canvas><script>const gl = c.getContext('webgl2'); /* gl_FragColor = vec4(1.0); */</script>`,
    });
    expect(webglInline.has3dFx).toBe(true);
    expect(webglInline.requiresLocalHttp).toBe(false);
    expect(webglInline.modeHint).toBe("webgl-inline");

    const threeHttp = detect3dAndRuntime({
      html: `<script type="module">import * as THREE from './three.mjs'; fetch('./scene.glb');</script>`,
      files: ["assets/hero.glb"],
    });
    expect(threeHttp.has3dFx).toBe(true);
    expect(threeHttp.requiresLocalHttp).toBe(true);
    expect(threeHttp.modeHint).toBe("3d-http-preview");
    expect(threeHttp.signals).toEqual(
      expect.arrayContaining(["three-namespace", "es-module-script", "3d-model-asset", "local-relative-fetch"])
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-178-serve-"));
    try {
      fs.writeFileSync(path.join(tmpDir, "index.html"), "<!doctype html><h1>Loopback OK</h1>", "utf8");

      // Reject prohibited ports explicitly (including FalkorDB 6390)
      for (const badPort of [5000, 6379, 6390, 11434, 54321]) {
        await expect(servePreview({ dir: tmpDir, port: badPort })).rejects.toMatchObject({
          code: "PROHIBITED_PORT",
        });
      }

      const srv = await servePreview({ dir: tmpDir, ttlMs: 10_000 });
      try {
        expect(srv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
        expect(PROHIBITED_PORTS).not.toContain(srv.port);
        const res = await fetch(srv.url);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Loopback OK");

        // Block path traversal over HTTP
        const traversalRes = await fetch(`${srv.url}../package.json`);
        expect([403, 404]).toContain(traversalRes.status);
      } finally {
        await srv.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-03b: bounded design-loop enforces builder!=critic, max 3 iterations, regression detection, and qc-live-motion forensic gates", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-178-loop-"));
    try {
      const collision = initDesignLoop({ projectName: "bad", builderAgent: "ui-crafter", criticAgent: "ui-crafter" });
      expect(collision.ok).toBe(false);
      expect(collision.errorCode).toBe("BUILDER_CRITIC_COLLISION");

      const initRes = initDesignLoop({ projectName: "vela-web", maxIterations: 3 }, { rootDir: tmpDir });
      expect(initRes.ok).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/design-loop/QUALITY_BAR.json"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/design-loop/ISSUES.json"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/design-loop/LOOP_STATE.json"))).toBe(true);

      // Iter 1: critical + low issue -> ITERATE, topImpactIssues sorted critical first
      const iter1 = recordDesignLoopIteration(
        {
          metrics: { score: 7.2, shannonEntropy: 3.8, overflowPx: 0 },
          issues: [
            { id: "low-1", severity: "low", category: "spacing", surface: "website", target: "footer", symptom: "Padding 2px tight", status: "open" },
            { id: "crit-1", severity: "critical", category: "contrast", surface: "website", target: ".hero-cta", symptom: "Low contrast", status: "open" },
          ],
        },
        { rootDir: tmpDir }
      );
      expect(iter1.decision).toBe("ITERATE");
      expect(iter1.topImpactIssues[0].id).toBe("crit-1");

      // Iter 2a: missing score or NaN score must NOT ACCEPT (defaults meetsScore to false)
      const missingScore = recordDesignLoopIteration(
        {
          metrics: { shannonEntropy: 4.1, overflowPx: 0 },
          issues: [
            { id: "crit-1", severity: "critical", category: "contrast", surface: "website", target: ".hero-cta", symptom: "Low contrast", status: "fixed" },
            { id: "low-1", severity: "low", category: "spacing", surface: "website", target: "footer", symptom: "Padding 2px tight", status: "fixed" },
          ],
        },
        { rootDir: tmpDir }
      );
      expect(missingScore.decision).toBe("ITERATE");

      // Iter 2b: fix crit-1, finite score >= minScore -> ACCEPT
      const iter2 = recordDesignLoopIteration(
        {
          metrics: { score: 9.1, shannonEntropy: 4.1, overflowPx: 0 },
          issues: [
            { id: "crit-1", severity: "critical", category: "contrast", surface: "website", target: ".hero-cta", symptom: "Low contrast", status: "fixed" },
            { id: "low-1", severity: "low", category: "spacing", surface: "website", target: "footer", symptom: "Padding 2px tight", status: "fixed" },
          ],
        },
        { rootDir: tmpDir }
      );
      expect(iter2.decision).toBe("ACCEPT");

      // Separate run checking regression + max iterations cap via MCP de_design_loop
      const regDir = "reg-loop";
      executeMcpTool("de_design_loop", { action: "init", projectName: "reg-test", loopDir: regDir, maxIterations: 3 }, { rootDir: tmpDir });
      executeMcpTool(
        "de_design_loop",
        {
          action: "record",
          loopDir: regDir,
          metrics: { score: 8.0 },
          issues: [{ id: "h-1", severity: "high", symptom: "Clipped label", status: "fixed" }],
        },
        { rootDir: tmpDir }
      );
      const reg = executeMcpTool(
        "de_design_loop",
        {
          action: "record",
          loopDir: regDir,
          metrics: { score: 7.1 },
          issues: [{ id: "h-1", severity: "high", symptom: "Clipped label returned", status: "open" }],
        },
        { rootDir: tmpDir }
      );
      expect(reg.decision).toBe("REGRESSION_DETECTED");

      const iter3 = recordDesignLoopIteration(
        {
          loopDir: regDir,
          metrics: { score: 7.8 },
          issues: [{ id: "h-1", severity: "high", symptom: "Still open", status: "open" }],
        },
        { rootDir: tmpDir }
      );
      expect(iter3.decision).toBe("HALT_MAX_ITERATIONS");

      // qc-live-motion /ship-verify forensic checks
      const forensicFail = qcLiveMotion({
        html: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`,
        requireForensicGates: true,
        videoArtifacts: ["captures/flow.mp4"],
        liveMetrics: {
          consoleErrors: [],
          pageErrors: [],
          horizontalOverflowPx: 0,
          shannonEntropy: 1.2,
          domShaBefore: "aaa",
          domShaAfter: "aaa",
          buttonExhaustivePass: false,
          causalPendingBlocked: true,
        },
      });
      expect(forensicFail.passed).toBe(false);
      const ruleIds = forensicFail.issues.map((i: { ruleId: string }) => i.ruleId);
      expect(ruleIds).toEqual(
        expect.arrayContaining([
          "BLANK_OR_LOW_ENTROPY_FRAME",
          "NO_DOM_MUTATION_OBSERVED",
          "BUTTON_EXHAUSTIVE_FAIL",
          "CAUSAL_PENDING_BLOCKED",
          "NON_WEBM_VIDEO_EVIDENCE",
        ])
      );

      const forensicPass = qcLiveMotion({
        html: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`,
        requireForensicGates: true,
        videoArtifacts: ["captures/flow.webm"],
        liveMetrics: {
          consoleErrors: [],
          pageErrors: [],
          horizontalOverflowPx: 0,
          shannonEntropy: 3.6,
          domShaBefore: "aaa",
          domShaAfter: "bbb",
          buttonExhaustivePass: true,
          causalPendingBlocked: false,
        },
      });
      expect(forensicPass.passed).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-04: surface-fx-uniforms.json provides 12 presets across 4 families with non-normative workbenchPaneReferenceBudget and GLSL/TSL snippets", () => {
    const catalog = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "catalogs/surface-fx-uniforms.json"), "utf8"));
    expect(catalog.webglBudgetPolicy.preferredArchitecture).toBe("single-shared-context-scissor-or-r3f-view");
    expect(catalog.webglBudgetPolicy.fallbackArchitecture).toBe("viewport-virtualized-intersection-observer");
    expect(catalog.webglBudgetPolicy.workbenchPaneReferenceBudget).toBe(2);
    expect(catalog.webglBudgetPolicy.normativeScope).toBe("non-normative-internal-workbench-reference");

    expect(catalog.items).toHaveLength(12);
    const ids = catalog.items.map((item: { id: string }) => item.id);
    for (const origId of ["lens-refraction-card", "ascii-glyph-matrix", "depth-relight-cursor", "canvas-destination-out-wipe"]) {
      expect(ids).toContain(origId);
    }
    const families = new Set(catalog.items.map((item: { family: string }) => item.family));
    expect(families.size).toBe(4);
    for (const item of catalog.items) {
      const coreSliders = item.paramSpecs.filter((s: { tier: string }) => s.tier === "core");
      expect(coreSliders.length).toBeLessThanOrEqual(3);
      if (["webgl1", "webgl2", "three-webgl2"].includes(item.engine)) {
        expect(typeof item.glslFragment).toBe("string");
        expect(item.glslFragment.length).toBeGreaterThan(40);
        expect(typeof item.threeTslSnippet).toBe("string");
        expect(item.threeTslSnippet.length).toBeGreaterThan(20);
      }
    }

    const r3fDoc = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "optional-packs/3d-shader/references/r3f-webgl-hygiene.md"),
      "utf8"
    );
    expect(r3fDoc).toContain("Single Shared Context");
    expect(r3fDoc).toContain("workbenchPaneReferenceBudget");
    const shaderSkill = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "skills/surface-shader-fx/SKILL.md"), "utf8");
    expect(shaderSkill).toContain("Single Shared WebGL Context");
  });

  it("AC-01 & AC-08: Lessons 21-22, plugin.json, MCP schemas, CLI commands, and Quarantine/Back-Reference Fence pass cleanly", async () => {
    const lessonsIndex = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "lessons/index.json"), "utf8"));
    expect(lessonsIndex.count).toBeGreaterThanOrEqual(24);
    expect(lessonsIndex.lessons.length).toBeGreaterThanOrEqual(24);
    expect(fs.existsSync(path.join(DESIGN_CRAFT_ROOT, "lessons/21-python-raster-and-hybrid-media-pipeline.md"))).toBe(true);
    expect(fs.existsSync(path.join(DESIGN_CRAFT_ROOT, "lessons/22-bounded-visual-design-loop-and-live-verify.md"))).toBe(true);

    const pluginJson = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "plugin.json"), "utf8"));
    expect(pluginJson.lessonsCount).toBeGreaterThanOrEqual(24);
    expect(pluginJson.readinessSkillMap["L2.4"]).toBeDefined();
    expect(pluginJson.capabilities.builderTools).toEqual(
      expect.arrayContaining(["de-detect-3d", "de-serve-preview", "de-prep-media", "de-design-loop"])
    );

    const mcpToolNames = listToolDefinitions().map((t) => t.name);
    expect(mcpToolNames).toEqual(
      expect.arrayContaining([
        "de-detect-3d",
        "detect-3d",
        "de-serve-preview",
        "serve-preview",
        "de-prep-media",
        "de_prep_media",
        "de-design-loop",
        "de_design_loop",
      ])
    );

    const cliDetect = await runCli(["detect-3d", "--html", "<script type='module'>THREE.Scene</script>"]);
    expect(cliDetect.code).toBe(0);
    expect(JSON.parse(cliDetect.stdout).modeHint).toBe("3d-http-preview");

    const pkgVerifier = await import(
      pathToFileURL(path.join(REPO_ROOT, "scripts/verify-github-repo-packaging.mjs")).href
    );
    const dcReport = pkgVerifier.verifyDesignCraftPackaging(DESIGN_CRAFT_ROOT, { requireMultiHostManifests: false });
    expect(dcReport.violations).toEqual([]);
    expect(dcReport.ok).toBe(true);

    // Quarantine & back-reference check across all files edited/created in Story 17.8A
    const touchedFiles = [
      "flows/cognitive-progressive.yaml",
      "engine/live-verify.mjs",
      "engine/builder-tools.mjs",
      "engine/qc-tools.mjs",
      "mcp/server.mjs",
      "plugin.json",
      "server.json",
      "catalogs/surface-fx-uniforms.json",
      "optional-packs/3d-shader/references/r3f-webgl-hygiene.md",
      "skills/surface-shader-fx/SKILL.md",
      "skills/creative-direction/SKILL.md",
      "lessons/index.json",
      "lessons/21-python-raster-and-hybrid-media-pipeline.md",
      "lessons/22-bounded-visual-design-loop-and-live-verify.md",
      "agents/flow-architect.md",
      "agents/creative-motion-agent.md",
      "agents/ui-crafter.md",
      "agents/design-auditor.md",
      "agents/design-orchestrator.md",
    ];
    for (const rel of touchedFiles) {
      const text = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, rel), "utf8");
      expect(text, `Forbidden backref in ${rel}`).not.toMatch(/crates\/|src\/features\/|\.agent\/skills\//);
    }
  });
});
