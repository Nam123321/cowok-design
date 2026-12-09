// @story 17.6
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runInstallCommand } from "../../packages/design-craft/bin/design-craft.mjs";
import {
  deCompileMotion,
  deEmitMakeItYours,
  deLockSpine,
} from "../../packages/design-craft/engine/builder-tools.mjs";
import { qcLiveMotion } from "../../packages/design-craft/engine/qc-tools.mjs";
import { executeMcpTool, listToolDefinitions } from "../../packages/design-craft/mcp/server.mjs";

const DESIGN_CRAFT_ROOT = path.resolve(process.cwd(), "packages/design-craft");

describe("Story 17.6: 6-Agent Multi-Surface Spine, qc-live-motion & Multi-IDE Packager", () => {
  it("AC-01: splits creative-motion-agent into L2.5/L3.5 and registers 6 agents & L2.5 readiness phase", () => {
    const pluginJson = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "plugin.json"), "utf8"));
    const flowYaml = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "flows/cognitive-progressive.yaml"), "utf8");
    const creativeMd = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "agents/creative-motion-agent.md"), "utf8");

    expect(pluginJson.agents).toContain("creative-motion-agent");
    expect(pluginJson.agents.length).toBeGreaterThanOrEqual(6);
    expect(pluginJson.readinessSkillMap["L2.5"]).toEqual(
      expect.arrayContaining(["creative-direction", "parametric-motion-choreography", "surface-shader-fx"])
    );
    expect(flowYaml).toContain("id: L2.5");
    expect(flowYaml).toContain("owner_agent: creative-motion-agent");
    expect(flowYaml).toContain("max_agents: 6");
    expect(creativeMd).toContain("commonBehaviors[]");
    expect(creativeMd).toContain("climaxScenes[]");
  });

  it("AC-02 & AC-03: locks Wave 1 spine (spineSha256), emits make-it-yours.json, records MCP receipts & enforces qc-live-motion", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-agent-spine-"));
    try {
      const mcpTools = listToolDefinitions().map((t) => t.name);
      expect(mcpTools.length).toBeGreaterThanOrEqual(19);
      expect(mcpTools).toContain("de-lock-spine");
      expect(mcpTools).toContain("de-emit-make-it-yours");
      expect(mcpTools).toContain("qc-live-motion");

      executeMcpTool("de-catalog-lookup", { catalog: "motion-archetypes" }, { rootDir: tmpDir });
      executeMcpTool("de-compile-motion", { archetype: "reveal-up", surface: "website" }, { rootDir: tmpDir });

      const locked = deLockSpine(
        {
          projectName: "Vela Optics",
          themeModes: ["light"],
          tokensCss: ":root { --action-primary: oklch(0.52 0.16 246); }",
          sharedComponentsCss: ".vela-card { border-radius: 20px; }",
          components: [{ id: "vela-card", tier: "spine" }],
          commonBehaviors: [{ id: "tactile-press", durationMs: 160 }, { id: "reveal-up", durationMs: 520 }],
          climaxScenes: [{ id: "iris-zoom-canvas", trigger: "scroll" }],
          assets: [{ id: "lens-1", path: "assets/lens-1.png" }],
        },
        { rootDir: tmpDir }
      );
      expect(locked.ok).toBe(true);
      expect(locked.spineSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/spine/shared-components.css"))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/spine/motion-spine.json"))).toBe(true);

      const miy = deEmitMakeItYours(
        {
          projectName: "Vela Optics",
          spineSha256: locked.spineSha256,
          slots: {
            copy: [{ id: "heroTitle", label: "Hero Title", targetSelectorOrFfId: "#hero-title", cssVarOrConfigKey: "CONFIG.heroTitle", defaultValue: "See clearly.", type: "text" }],
            brand: [{ id: "accentColor", label: "Accent Color", targetSelectorOrFfId: ":root", cssVarOrConfigKey: "--action-primary", defaultValue: "oklch(0.52 0.16 246)", type: "color" }],
            focalAnchor: [{ id: "irisCenter", label: "Iris Coordinates", targetSelectorOrFfId: "#eye-canvas", cssVarOrConfigKey: "CONFIG.iris", defaultValue: { x: 1184, y: 540, r: 196 }, type: "coordinates" }],
            productLayers: [],
            pacing: [],
          },
        },
        { rootDir: tmpDir }
      );
      expect(miy.ok).toBe(true);
      expect(miy.slotCount).toBe(3);
      expect(fs.existsSync(path.join(tmpDir, ".cowok-design/make-it-yours.json"))).toBe(true);

      // Fail-closed on sibling bounding-box collision, WAAPI fill:'both' without cancel, missing favicon, and wrong spineSha
      const badQc = qcLiveMotion(
        {
          html: `<html><head><title>Bad</title></head><body><script>el.animate([],{duration:300,fill:'both'})</script></body></html>`,
          expectedSpineSha256: locked.spineSha256,
          requireReceipts: ["de-catalog-lookup", "de-compile-motion", "de-lock-spine"],
          siblingBoxes: [
            {
              group: "lens-tags-mobile",
              items: [
                { id: "tag-1", x: 10, y: 200, width: 120, height: 20 },
                { id: "tag-2", x: 70, y: 200, width: 120, height: 20 },
              ],
            },
          ],
        },
        { rootDir: tmpDir }
      );
      expect(badQc.passed).toBe(false);
      const codes = badQc.issues.map((i: { ruleId: string }) => i.ruleId);
      expect(codes).toContain("SIBLING_BBOX_COLLISION");
      expect(codes).toContain("MISSING_FAVICON_DATA_URI");
      expect(codes).toContain("WAAPI_FILL_BOTH_BLANK_TRAP");
      expect(codes).toContain("SPINE_INHERITANCE_MISSING");

      // Passes cleanly when fixed + matching spineSha + valid receipts + non-colliding sibling boxes
      const goodQc = qcLiveMotion(
        {
          html: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body data-spine-sha="${locked.spineSha256}"><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`,
          expectedSpineSha256: locked.spineSha256,
          requireReceipts: ["de-catalog-lookup", "de-compile-motion", "de-lock-spine"],
          siblingBoxes: [
            {
              group: "lens-tags-mobile",
              items: [
                { id: "tag-1", x: 10, y: 200, width: 32, height: 20 },
                { id: "tag-2", x: 90, y: 200, width: 32, height: 20 },
              ],
            },
          ],
          liveMetrics: {
            consoleErrors: [],
            pageErrors: [],
            horizontalOverflowPx: 0,
            motionDeltas: { scrollCanvasChanged: true, lensSpreadChanged: true },
          },
        },
        { rootDir: tmpDir }
      );
      expect(goodQc.passed).toBe(true);
      expect(goodQc.receiptAudit.missing).toEqual([]);
      expect(deCompileMotion({ archetype: "reveal-up" }).ok).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("AC-04: packages multi-agent manifests & hooks for Claude Code, VS Code Copilot, Cursor & Codex CLI", () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "multi-agent-spine-ide-"));
    try {
      const claudeDir = path.join(tmpBase, "claude");
      runInstallCommand({ target: "claude", dir: claudeDir, skipRea: true });
      expect(fs.existsSync(path.join(claudeDir, ".claude-plugin/plugin.json"))).toBe(true);
      expect(fs.existsSync(path.join(claudeDir, ".claude/hooks/hooks.json"))).toBe(true);
      const claudeAuditor = fs.readFileSync(path.join(claudeDir, ".claude/agents/design-auditor.md"), "utf8");
      expect(claudeAuditor).toContain("disallowedTools: [Edit, Write, NotebookEdit]");
      expect(claudeAuditor).toContain("permissionMode: plan");
      expect(fs.existsSync(path.join(claudeDir, ".claude/agents/creative-motion-agent.md"))).toBe(true);

      const vscodeDir = path.join(tmpBase, "vscode");
      runInstallCommand({ target: "vscode", dir: vscodeDir, skipRea: true });
      expect(fs.existsSync(path.join(vscodeDir, ".github/agents/design-auditor.agent.md"))).toBe(true);
      expect(fs.existsSync(path.join(vscodeDir, ".github/agents/creative-motion-agent.agent.md"))).toBe(true);
      expect(fs.existsSync(path.join(vscodeDir, ".vscode/mcp.json"))).toBe(true);
      expect(fs.readFileSync(path.join(vscodeDir, "AGENTS.md"), "utf8")).toContain("de-lock-spine");

      const codexDir = path.join(tmpBase, "codex");
      runInstallCommand({ target: "codex", dir: codexDir, skipRea: true });
      expect(fs.existsSync(path.join(codexDir, ".codex/config.toml"))).toBe(true);
      expect(fs.existsSync(path.join(codexDir, ".codex/agents/creative-motion-agent.toml"))).toBe(true);
      expect(fs.existsSync(path.join(codexDir, "AGENTS.md"))).toBe(true);

      const cursorDir = path.join(tmpBase, "cursor");
      runInstallCommand({ target: "cursor", dir: cursorDir, skipRea: true });
      expect(fs.existsSync(path.join(cursorDir, ".cursor/agents/creative-motion-agent.md"))).toBe(true);
      expect(fs.existsSync(path.join(cursorDir, ".cursor/mcp.json"))).toBe(true);
      expect(fs.existsSync(path.join(cursorDir, "AGENTS.md"))).toBe(true);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
