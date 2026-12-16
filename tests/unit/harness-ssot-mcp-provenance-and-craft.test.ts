// @implements AC-01, AC-02, AC-03, AC-04, AC-05, AC-06 (SSOT Manifests, Doctor/Local Install, Full MCP Capabilities, OKLCH Math & Typography Guard, HMAC Provenance Gate, Orchestrator & Behavioral Audit)
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  runAuditRunCommand,
  runDoctorCommand,
  runInstallCommand,
  runOrchestrateCommand,
} from "../../packages/design-craft/bin/design-craft.mjs";
import {
  computeFileSha256,
  deBrandPreview,
  deCompileMotion,
  deLockSpine,
  deTokensOklch,
  hexToOklch,
  verifySessionReceipts,
} from "../../packages/design-craft/engine/builder-tools.mjs";
import { buildWaveOrchestrationBundle, inspectProjectSpineAndSpecs } from "../../packages/design-craft/engine/orchestrator.mjs";
import { qcLiveMotion } from "../../packages/design-craft/engine/qc-tools.mjs";
import {
  executeMcpTool,
  handleJsonRpcRequest,
  listResourceDefinitions,
  readResourceByUri,
} from "../../packages/design-craft/mcp/server.mjs";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");
const SERVER_PATH = path.join(DESIGN_CRAFT_ROOT, "mcp", "server.mjs");
const CLI_PATH = path.join(DESIGN_CRAFT_ROOT, "bin", "design-craft.mjs");

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function sendMcpStdioRequests(rootDir: string, requests: unknown[]): Promise<JsonRpcResponse[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER_PATH], {
      cwd: DESIGN_CRAFT_ROOT,
      env: { ...process.env, DESIGN_CRAFT_ROOT: rootDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const responses: JsonRpcResponse[] = [];
    let buffer = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) responses.push(JSON.parse(line));
      }
      if (responses.length >= requests.length) {
        child.stdin.end();
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 && responses.length < requests.length) {
        reject(new Error(`MCP server exited (${code}): ${stderr}`));
      } else {
        resolve(responses);
      }
    });
    for (const req of requests) {
      child.stdin.write(`${JSON.stringify(req)}\n`);
    }
  });
}

function runCliAsync(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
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

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

describe("Design Craft Harness SSOT, Full MCP Protocol, OKLCH & Craft, HMAC Provenance & CLI Orchestrator", () => {
  it("AC-01: enforces SSOT manifests (24/24 skills mapped, 20 lessons/index.json, clean agent URIs, zero backrefs)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "package.json"), "utf8"));
    expect(pkg.name).toBe("design-craft");
    expect(pkg.version).toBe("1.0.0");
    expect(pkg.type).toBe("module");
    expect(pkg.bin).toEqual({
      "design-craft": "./bin/design-craft.mjs",
      "design-craft-mcp": "./mcp/server.mjs",
    });
    expect(pkg.files).toEqual(
      expect.arrayContaining([
        "plugin.json",
        "server.json",
        "gemini-extension.json",
        "GEMINI.md",
        "agents",
        "bin",
        "catalogs",
        "engine",
        "flows",
        "lessons",
        "mcp",
        "optional-packs",
        "references",
        "rubrics",
        "skills",
        "templates",
      ])
    );

    const readme = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "README.md"), "utf8");
    expect(readme).toContain("24 Flat 1-Level Skills");
    expect(readme).toContain("24 Craft Lessons");
    expect(readme).toContain("6 Specialized Agents");
    expect(readme).toContain("28+ typed MCP tools");

    const pluginJson = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "plugin.json"), "utf8"));
    expect(pluginJson.skillsCount).toBe(24);
    expect(pluginJson.lessonsCount).toBeGreaterThanOrEqual(24);
    expect(pluginJson.agentsCount).toBe(6);
    expect(pluginJson.capabilities.discoveryTools).toContain("cowok_discover");
    expect(pluginJson.capabilities.builderTools.length).toBeGreaterThanOrEqual(11);
    expect(pluginJson.capabilities.qcAuditTools.length).toBeGreaterThanOrEqual(7);
    expect(pluginJson.readinessSkillMap.L1).toContain("archify-diagram");

    const diskSkills = fs
      .readdirSync(path.join(DESIGN_CRAFT_ROOT, "skills"), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(diskSkills).toHaveLength(24);
    const mappedSkills = new Set(Object.values(pluginJson.readinessSkillMap as Record<string, string[]>).flat());
    for (const slug of diskSkills) {
      expect(mappedSkills.has(slug), `Orphan skill '${slug}' missing from readinessSkillMap`).toBe(true);
    }

    const serverJson = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "server.json"), "utf8"));
    const geminiExt = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "gemini-extension.json"), "utf8"));
    expect(serverJson.description).toContain("24 Verb-First Skills");
    expect(serverJson.description).toContain("24 Craft Lessons");
    expect(geminiExt.description).toContain("24 Verb-First Skills");
    expect(geminiExt.description).toContain("24 Craft Lessons");

    const lessonsIndex = JSON.parse(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "lessons/index.json"), "utf8"));
    expect(lessonsIndex.schemaVersion).toBe("1.0");
    expect(lessonsIndex.count).toBeGreaterThanOrEqual(24);
    expect(lessonsIndex.lessons.length).toBeGreaterThanOrEqual(24);

    const byId = new Map<string, { mandatoryForWaves: string[] }>(
      lessonsIndex.lessons.map((l: { id: string; mandatoryForWaves: string[] }) => [l.id, l])
    );
    for (const id of ["14", "15", "16", "18", "19", "20"]) {
      expect(byId.get(id)?.mandatoryForWaves).toContain("wave-1");
    }
    for (const id of ["16", "17", "18", "20"]) {
      expect(byId.get(id)?.mandatoryForWaves).toContain("wave-2a-web");
    }
    for (const id of ["01", "06", "11", "16", "17"]) {
      expect(byId.get(id)?.mandatoryForWaves).toContain("wave-2b-app");
    }
    for (const id of ["18", "20"]) {
      expect(byId.get(id)?.mandatoryForWaves).toContain("wave-2c-deck");
    }
    for (const id of ["12", "13", "18", "20"]) {
      expect(byId.get(id)?.mandatoryForWaves).toContain("wave-3-audit");
    }

    for (const agentFile of ["brand-stylist.md", "creative-motion-agent.md", "design-auditor.md", "ui-crafter.md"]) {
      const text = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "agents", agentFile), "utf8");
      expect(text, `Brace-glob URI still present in ${agentFile}`).not.toMatch(/cowok:\/\/[^\s)]*\{[^}]*,|cowok:\/\/[^\s)]*\{\d+\.\.\d+\}/);
    }
    expect(fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "agents/design-auditor.md"), "utf8")).toContain(
      "Interactive Execution Proof"
    );
    const motionAgentMd = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "agents/creative-motion-agent.md"), "utf8");
    expect(motionAgentMd).toContain("commonBehaviors[]");
    expect(motionAgentMd).toContain("climaxScenes[]");

    const forbiddenBackrefRe = /crates\/|html_forge::|plugin_host::|spec_registry::|motion_compiler\.rs|fx_catalog_manifest\.rs|_iwish-output\//;
    for (const filePath of walkFiles(DESIGN_CRAFT_ROOT)) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `Forbidden internal back-reference in ${filePath}`).not.toMatch(forbiddenBackrefRe);
    }
  });

  it("AC-02: install --local copies 24 skills + 20 lessons + index.json, aligns Claude/VSCode manifests, enforces fail-closed Claude hook & doctor", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-install-doctor-"));
    try {
      const agDir = path.join(tmpBase, "antigravity-proj");
      const installRes = runInstallCommand({ target: "antigravity", dir: agDir, local: true, skipRea: true });
      expect(installRes.ok).toBe(true);
      expect(installRes.local).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/lessons/index.json"))).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/lessons/20-short-wide-viewport-and-backdrop-hygiene.md"))).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/skills/archify-diagram/SKILL.md"))).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/catalogs/motion-archetypes.json"))).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/references/landing-motion-recipes/kinetic-hero-and-scroll.md"))).toBe(true);
      expect(fs.existsSync(path.join(agDir, ".agents/design-craft/antigravity-mcp-entry.json"))).toBe(true);

      const agMcp = JSON.parse(fs.readFileSync(path.join(agDir, ".agents/design-craft/antigravity-mcp-entry.json"), "utf8"));
      expect(agMcp.mcpServers["design-craft"].command).toBe("node");
      expect(agMcp.mcpServers["design-craft"].args[0]).toBe(path.resolve(DESIGN_CRAFT_ROOT, "mcp/server.mjs"));

      const doctorPass = await runDoctorCommand({ dir: agDir });
      expect(doctorPass.ok).toBe(true);
      expect(doctorPass.skills.count).toBe(24);
      expect(doctorPass.lessons.count).toBeGreaterThanOrEqual(24);
      expect(doctorPass.agents.count).toBe(6);
      expect(doctorPass.mcpStdio.ok).toBe(true);
      expect(doctorPass.mcpStdio.toolCount).toBeGreaterThanOrEqual(24);
      expect(doctorPass.foreignCollisions).toEqual([]);

      fs.mkdirSync(path.join(agDir, ".agents/skills/ckm-design-rogue"), { recursive: true });
      fs.mkdirSync(path.join(agDir, ".agent/skills/ui-ux-pro-max"), { recursive: true });
      const doctorFailCli = await runCliAsync(["doctor", "--dir", agDir]);
      expect(doctorFailCli.code).not.toBe(0);
      const doctorFailJson = JSON.parse(doctorFailCli.stdout);
      expect(doctorFailJson.ok).toBe(false);
      expect(doctorFailJson.foreignCollisions.length).toBeGreaterThanOrEqual(2);

      // VS Code target emits "servers" container key in .vscode/mcp.json
      const vscodeDir = path.join(tmpBase, "vscode-proj");
      runInstallCommand({ target: "vscode", dir: vscodeDir, skipRea: true });
      const vscodeMcp = JSON.parse(fs.readFileSync(path.join(vscodeDir, ".vscode/mcp.json"), "utf8"));
      expect(vscodeMcp.servers?.["design-craft"]).toBeDefined();

      // Claude plugin.json aligns paths to ../.claude/* and PostToolUse hook fails closed on missing key / empty receipts / tampered HMAC
      const claudeDir = path.join(tmpBase, "claude-proj");
      runInstallCommand({ target: "claude", dir: claudeDir, skipRea: true });
      const claudePlugin = JSON.parse(fs.readFileSync(path.join(claudeDir, ".claude-plugin/plugin.json"), "utf8"));
      expect(claudePlugin.skills).toBe("../.claude/skills");
      expect(claudePlugin.agents).toBe("../.claude/agents");
      expect(claudePlugin.hooks).toBe("../.claude/hooks/hooks.json");
      expect(claudePlugin.mcpServers).toBe("../.mcp.json");

      const hooksJson = JSON.parse(fs.readFileSync(path.join(claudeDir, ".claude/hooks/hooks.json"), "utf8"));
      const hookCmd: string = hooksJson.hooks.PostToolUse[0].hooks[0].command;
      expect(hookCmd).not.toContain('process.exit(0)"');
      expect(hookCmd).toContain("createHmac");
      const inlineJs = hookCmd.replace(/^node -e "/, "").replace(/"$/, "");

      // Missing session-state.json -> fails non-zero
      expect(() =>
        execFileSync(process.execPath, ["-e", inlineJs], { cwd: claudeDir, stdio: "pipe" })
      ).toThrow();

      // Empty receipts / missing key -> fails non-zero
      fs.mkdirSync(path.join(claudeDir, ".cowok-design"), { recursive: true });
      fs.writeFileSync(path.join(claudeDir, ".cowok-design/session-state.json"), JSON.stringify({ receipts: [] }), "utf8");
      expect(() =>
        execFileSync(process.execPath, ["-e", inlineJs], { cwd: claudeDir, stdio: "pipe" })
      ).toThrow();

      // Empty key with receipt -> fails non-zero
      fs.writeFileSync(path.join(claudeDir, ".cowok-design/.session-hmac.key"), "   \n", "utf8");
      expect(() =>
        execFileSync(process.execPath, ["-e", inlineJs], { cwd: claudeDir, stdio: "pipe" })
      ).toThrow();

      // Tampered receipt HMAC -> fails non-zero
      fs.writeFileSync(path.join(claudeDir, ".cowok-design/.session-hmac.key"), "a".repeat(64) + "\n", "utf8");
      fs.writeFileSync(
        path.join(claudeDir, ".cowok-design/session-state.json"),
        JSON.stringify({ receipts: [{ tool: "de-lock-spine", hmac: "0".repeat(64) }] }),
        "utf8"
      );
      expect(() =>
        execFileSync(process.execPath, ["-e", inlineJs], { cwd: claudeDir, stdio: "pipe" })
      ).toThrow();
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("AC-03: real stdio MCP server serves 20 tools, resources/list+read, prompts/list+get, cowok_discover & strict schema validation", async () => {
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-mcp-"));
    try {
      fs.mkdirSync(path.join(tmpProj, ".cowok-design/specs"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpProj, ".cowok-design/specs/02_BRAND_IDENTITY.md"),
        "# Brand Identity\nPrimary: #6A5CFF\nSerif is italic accent only.\n",
        "utf8"
      );

      const responses = await sendMcpStdioRequests(tmpProj, [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
        {
          jsonrpc: "2.0",
          id: 4,
          method: "resources/read",
          params: { uri: "cowok://design-craft/skills/oklch-palette" },
        },
        {
          jsonrpc: "2.0",
          id: 5,
          method: "resources/read",
          params: { uri: "cowok://design-craft/lessons/16-tactile-microinteractions" },
        },
        {
          jsonrpc: "2.0",
          id: 6,
          method: "resources/read",
          params: { uri: "cowok://projects/current/specs/02_BRAND_IDENTITY.md" },
        },
        { jsonrpc: "2.0", id: 7, method: "prompts/list", params: {} },
        {
          jsonrpc: "2.0",
          id: 8,
          method: "prompts/get",
          params: { name: "wave-1", arguments: { projectDir: tmpProj } },
        },
        {
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "cowok_discover", arguments: { query: "oklch", phase: "L2", kind: "skill" } },
        },
        {
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: { name: "de-tokens-oklch", arguments: { themeModes: ["night"], unexpectedExtraProp: true } },
        },
        {
          jsonrpc: "2.0",
          id: 11,
          method: "resources/read",
          params: { uri: "cowok://design-craft/skills/../../etc/passwd" },
        },
      ]);

      const caps = responses[0].result?.capabilities as Record<string, unknown>;
      expect(caps).toMatchObject({ tools: {}, resources: {}, prompts: {} });

      const tools = responses[1].result?.tools as Array<{ name: string }>;
      expect(tools.length).toBeGreaterThanOrEqual(24);
      expect(tools.map((t) => t.name)).toContain("cowok_discover");

      const resources = responses[2].result?.resources as Array<{ uri: string }>;
      expect(resources.some((r) => r.uri === "cowok://design-craft/skills/oklch-palette")).toBe(true);
      expect(resources.some((r) => r.uri === "cowok://design-craft/lessons/16-tactile-microinteractions")).toBe(true);
      expect(resources.some((r) => r.uri === "cowok://projects/current/specs/02_BRAND_IDENTITY.md")).toBe(true);

      const skillContents = responses[3].result?.contents as Array<{ text: string }>;
      const lessonContents = responses[4].result?.contents as Array<{ text: string }>;
      const specContents = responses[5].result?.contents as Array<{ text: string }>;
      expect(skillContents[0].text).toContain("oklch-palette");
      expect(lessonContents[0].text).toContain("Tactile Micro-Interactions");
      expect(specContents[0].text).toContain("#6A5CFF");

      const prompts = responses[6].result?.prompts as Array<{ name: string }>;
      expect(prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining(["wave-1", "wave-1.5", "wave-2a-web", "wave-2b-app", "wave-2c-deck", "wave-3-audit"])
      );
      const wave1Prompt = responses[7].result?.messages as Array<{ content: { text: string } }>;
      expect(wave1Prompt[0].content.text).toContain("Slot 1");
      expect(wave1Prompt[0].content.text).toContain("ckm:*");

      const discoverRes = JSON.parse(
        ((responses[8].result?.content as Array<{ text: string }>)[0] ?? { text: "{}" }).text
      );
      expect(discoverRes.ok).toBe(true);
      expect(discoverRes.items.some((i: { slug: string }) => i.slug === "oklch-palette")).toBe(true);

      expect(responses[9].result?.isError).toBe(true);
      const schemaErr = JSON.parse(((responses[9].result?.content as Array<{ text: string }>)[0] ?? { text: "{}" }).text);
      expect(schemaErr.error).toBe("INVALID_PARAMS");

      expect(responses[10].error?.code).toBe(-32602);

      const sessionState = JSON.parse(
        fs.readFileSync(path.join(tmpProj, ".cowok-design/session-state.json"), "utf8")
      );
      expect(sessionState.skillsLoaded).toContain("oklch-palette");
      expect(sessionState.lessonsLoaded).toContain("16-tactile-microinteractions");
      expect(sessionState.resourceReads[0].hmac).toMatch(/^[0-9a-f]{64}$/);

      // Tightened nested schema validation
      expect(() => executeMcpTool("de-tokens-oklch", {}, { rootDir: tmpProj })).toThrow(/Missing required parameter/);
      expect(() => executeMcpTool("qc-a11y-contrast", { pairs: [] }, { rootDir: tmpProj })).toThrow(/at least 1/);
      expect(() => executeMcpTool("qc-chart-and-data", { charts: [] }, { rootDir: tmpProj })).toThrow(/at least 1/);
      expect(() =>
        executeMcpTool("qc-chart-and-data", { charts: [{ series: [{ label: "Q1" }] }] }, { rootDir: tmpProj })
      ).toThrow(/oneOf/);
      expect(() =>
        executeMcpTool(
          "qc-live-motion",
          { liveMetrics: { motionDeltas: { probe: { nested: 1 } } } },
          { rootDir: tmpProj }
        )
      ).toThrow(/INVALID_PARAMS|must be of type/);
      expect(() =>
        executeMcpTool(
          "de-brand-preview",
          { themeModes: ["night"], themes: { night: { rogueField: true } } },
          { rootDir: tmpProj }
        )
      ).toThrow(/additionalProperties: false/);
      expect(() =>
        executeMcpTool(
          "de-lock-spine",
          { components: [{}], commonBehaviors: [{ id: "press" }] },
          { rootDir: tmpProj }
        )
      ).toThrow(/Missing required parameter/);
      expect(() =>
        executeMcpTool(
          "de-emit-make-it-yours",
          { slots: { copy: [{}] } },
          { rootDir: tmpProj }
        )
      ).toThrow(/Missing required parameter/);
    } finally {
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  it("AC-04: hexToOklch computes #6A5CFF & #040406, deBrandPreview honors anchorHex/bgAnchorHex, global typography guard + MCP isError", () => {
    const violet = hexToOklch("#6A5CFF");
    expect(violet.H).toBeGreaterThanOrEqual(278);
    expect(violet.H).toBeLessThanOrEqual(286);
    expect(violet.C).toBeGreaterThan(0.2);

    const blackBg = hexToOklch("#040406");
    expect(blackBg.L).toBeGreaterThanOrEqual(0.08);
    expect(blackBg.L).toBeLessThanOrEqual(0.14);

    const tokens = deTokensOklch({
      themeModes: ["night"],
      anchorHex: "#6A5CFF",
      bgAnchorHex: "#040406",
    });
    const nightTokens = tokens.themes.night.tokens;
    expect(nightTokens["--brand-anchor-oklch"]).toContain(String(violet.H));
    expect(nightTokens["--action-primary"]).toContain(String(violet.H));
    expect(nightTokens["--bg-workspace"]).toContain(blackBg.L.toFixed(3));

    const preview = deBrandPreview({
      brandName: "Violet Forge",
      themeModes: ["night"],
      anchorHex: "#6A5CFF",
      bgAnchorHex: "#040406",
    });
    expect(preview.html).toContain(String(violet.H));
    expect(preview.html).toContain(blackBg.L.toFixed(3));

    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-craft-"));
    try {
      fs.mkdirSync(path.join(tmpProj, ".cowok-design/specs"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpProj, ".cowok-design/specs/02_BRAND_IDENTITY.md"),
        "# Brand Identity\nDisplay font: Plus Jakarta Sans.\nNever use ui-serif or serif for display headings; serif for italic phrase only.\n",
        "utf8"
      );

      // 2nd --font-display declaration without trailing semicolon still triggers BRAND_TYPOGRAPHY_VIOLATION
      const badLock = deLockSpine(
        {
          projectName: "Violet Forge",
          themeModes: ["night"],
          tokensCss: `:root { --font-display: 'Plus Jakarta Sans', sans-serif; } [data-theme="night"] { --font-display: ui-serif }`,
          components: [{ id: "card" }],
          commonBehaviors: [{ id: "tactile-press" }],
        },
        { rootDir: tmpProj }
      );
      expect(badLock.ok).toBe(false);
      expect(badLock.errorCode).toBe("BRAND_TYPOGRAPHY_VIOLATION");
      expect(fs.existsSync(path.join(tmpProj, ".cowok-design/spine/tokens.css"))).toBe(false);

      // MCP tools/call propagates ok:false + errorCode as isError: true
      const mcpErrResp = handleJsonRpcRequest(
        {
          jsonrpc: "2.0",
          id: 77,
          method: "tools/call",
          params: {
            name: "de-lock-spine",
            arguments: {
              projectName: "Violet Forge",
              themeModes: ["night"],
              tokensCss: `:root { --font-display: 'Georgia', serif; }`,
              components: [{ id: "card" }],
              commonBehaviors: [{ id: "tactile-press" }],
            },
          },
        },
        { rootDir: tmpProj }
      );
      expect(mcpErrResp?.result?.isError).toBe(true);

      const compiled = deCompileMotion({
        archetype: "reveal-up",
        emitClimaxModule: true,
        climaxPreset: "all",
      });
      expect(compiled.climaxModuleJs).toContain("initVolumetricVioletRays");
      expect(compiled.climaxModuleJs).toContain("initFlipLiveKanban");
      expect(compiled.climaxModuleJs).toContain("initSharedBentoUnderglow");
      expect(compiled.climaxModuleJs).toContain("initPrismBeamParticles");
      expect(compiled.climaxModuleJs).toContain("prefers-reduced-motion");

      const goodLock = deLockSpine(
        {
          projectName: "Violet Forge",
          themeModes: ["night"],
          tokensCss: `:root { --font-display: 'Plus Jakarta Sans', sans-serif; --action-primary: ${nightTokens["--action-primary"]}; }`,
          sharedComponentsCss: ".vf-card { border-radius: 16px; }",
          climaxFxJs: compiled.climaxModuleJs,
          components: [{ id: "vf-card" }],
          commonBehaviors: [{ id: "tactile-press" }],
          climaxScenes: [{ id: "volumetric-violet-rays" }],
        },
        { rootDir: tmpProj }
      );
      expect(goodLock.ok).toBe(true);
      expect(goodLock.climaxFxSha256).toBe(computeFileSha256(compiled.climaxModuleJs));
      expect(fs.existsSync(path.join(tmpProj, ".cowok-design/spine/climax-fx.js"))).toBe(true);
      const assetManifest = JSON.parse(
        fs.readFileSync(path.join(tmpProj, ".cowok-design/spine/asset-manifest.json"), "utf8")
      );
      expect(assetManifest.climaxFxSha256).toBe(goodLock.climaxFxSha256);
    } finally {
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  it("AC-05: enforces HMAC-SHA256 on receipts & resourceReads, targetHtmlSha256, balanced WAAPI scanner, font/hue & fail-closed checks", async () => {
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-hmac-"));
    try {
      const surfaceHtml = `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><main data-ff-id="hero"><h1>Violet Launch</h1></main><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`;
      const htmlSha = computeFileSha256(surfaceHtml);

      await sendMcpStdioRequests(tmpProj, [
        { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "cowok://design-craft/skills/craft-screen" } },
        { jsonrpc: "2.0", id: 2, method: "resources/read", params: { uri: "cowok://design-craft/skills/creative-direction" } },
        { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "cowok://design-craft/lessons/16-tactile-microinteractions" } },
        { jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "cowok://design-craft/lessons/18-parametric-motion-and-kinetic-type" } },
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "de-patch-dom",
            arguments: { html: surfaceHtml, patches: [] },
            _meta: { waveId: "wave-2a-web", agentRole: "ui-crafter", surface: "website", targetSha256: htmlSha },
          },
        },
      ]);

      const keyStat = fs.statSync(path.join(tmpProj, ".cowok-design/.session-hmac.key"));
      expect(keyStat.mode & 0o777).toBe(0o600);
      expect(verifySessionReceipts(tmpProj).valid).toBe(true);

      // Valid qcLiveMotion passes (and "sans-serif" does not false-positive on "serif" forbidden token)
      const passRes = qcLiveMotion(
        {
          html: surfaceHtml,
          verifyHmac: true,
          requireMcpTransport: true,
          minSkillsLoaded: 2,
          minLessonsLoaded: 2,
          requireSurfaceWaveReceipts: {
            surface: "website",
            waveId: "wave-2a-web",
            requiredTools: ["de-patch-dom"],
            targetHtmlSha256: htmlSha,
          },
          liveMetrics: {
            consoleErrors: [],
            pageErrors: [],
            horizontalOverflowPx: 0,
            requireLiveAmbient: true,
            idlePixelDelta: 42,
            computedDisplayFont: "'Plus Jakarta Sans', sans-serif",
            forbiddenDisplayFonts: ["Georgia", "Times New Roman", "serif"],
            observedBrandHueDeg: 281.5,
            expectedBrandHueDeg: 280.3,
            maxHueDeltaDeg: 12,
          },
        },
        { rootDir: tmpProj }
      );
      expect(passRes.passed).toBe(true);
      expect(passRes.hmacAudit?.valid).toBe(true);

      // P0-1: Mismatched targetHtmlSha256 vs html -> STALE_TARGET_SHA256 even if receipt has targetHtmlSha256
      const mismatchRes = qcLiveMotion(
        {
          html: surfaceHtml.replace("Violet Launch", "Other HTML"),
          requireSurfaceWaveReceipts: {
            surface: "website",
            waveId: "wave-2a-web",
            requiredTools: ["de-patch-dom"],
            targetHtmlSha256: htmlSha,
          },
        },
        { rootDir: tmpProj }
      );
      expect(mismatchRes.passed).toBe(false);
      expect(mismatchRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("STALE_TARGET_SHA256");

      // P0-1: requireSurfaceWaveReceipts without html/filePath/targetHtmlSha256 -> MISSING_TARGET_HTML
      const noTargetRes = qcLiveMotion(
        {
          requireSurfaceWaveReceipts: {
            surface: "website",
            waveId: "wave-2a-web",
            requiredTools: ["de-patch-dom"],
          },
        },
        { rootDir: tmpProj }
      );
      expect(noTargetRes.passed).toBe(false);
      expect(noTargetRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("MISSING_TARGET_HTML");

      // P0-1: filePath without ctx.rootDir -> MISSING_ROOT_DIR
      const noRootRes = qcLiveMotion({ filePath: "index.html" }, {});
      expect(noRootRes.passed).toBe(false);
      expect(noRootRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("MISSING_ROOT_DIR");

      // P0-1: missing computedDisplayFont when forbiddenDisplayFonts set + missing observedBrandHueDeg when expectedBrandHueDeg set
      const missingMetricsRes = qcLiveMotion(
        {
          html: surfaceHtml,
          liveMetrics: {
            forbiddenDisplayFonts: ["Georgia", "serif"],
            expectedBrandHueDeg: 280,
          },
        },
        { rootDir: tmpProj }
      );
      const missingMetricCodes = missingMetricsRes.issues.map((i: { ruleId: string }) => i.ruleId);
      expect(missingMetricCodes).toContain("MISSING_COMPUTED_DISPLAY_FONT");
      expect(missingMetricCodes).toContain("MISSING_OBSERVED_BRAND_HUE");

      // P2-2: WAAPI fill:'both' inside translate3d(0,0,0) cannot evade balanced parenthesis scanner
      const nestedWaapiHtml = `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><script>el.animate([{transform:'translate3d(0,0,0)'}],{duration:300,fill:'both'})</script><style>@media (prefers-reduced-motion: reduce){}</style></body></html>`;
      const waapiRes = qcLiveMotion({ html: nestedWaapiHtml }, { rootDir: tmpProj });
      expect(waapiRes.passed).toBe(false);
      expect(waapiRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("WAAPI_FILL_BOTH_BLANK_TRAP");

      // Adversarial 1: Stale/edited HTML without re-running MCP tool -> STALE_TARGET_SHA256
      const editedHtml = surfaceHtml.replace("Violet Launch", "Edited Bypass");
      const staleRes = qcLiveMotion(
        {
          html: editedHtml,
          verifyHmac: true,
          requireSurfaceWaveReceipts: {
            surface: "website",
            waveId: "wave-2a-web",
            requiredTools: ["de-patch-dom"],
          },
        },
        { rootDir: tmpProj }
      );
      expect(staleRes.passed).toBe(false);
      expect(staleRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("STALE_TARGET_SHA256");

      // Adversarial 2: Dead static ambient, Georgia display font, hue drift, insufficient skills/lessons, missing wave
      const metricFailRes = qcLiveMotion(
        {
          html: surfaceHtml,
          minSkillsLoaded: 10,
          minLessonsLoaded: 10,
          requireSurfaceWaveReceipts: {
            surface: "slide-deck",
            waveId: "wave-2c-deck",
            requiredTools: ["de-patch-dom"],
          },
          liveMetrics: {
            requireLiveAmbient: true,
            idlePixelDelta: 0,
            computedDisplayFont: "Georgia, serif",
            forbiddenDisplayFonts: ["Georgia", "Times New Roman", "serif"],
            observedBrandHueDeg: 262,
            expectedBrandHueDeg: 280.3,
            maxHueDeltaDeg: 12,
          },
        },
        { rootDir: tmpProj }
      );
      const metricCodes = metricFailRes.issues.map((i: { ruleId: string }) => i.ruleId);
      expect(metricCodes).toContain("INSUFFICIENT_SKILL_COVERAGE");
      expect(metricCodes).toContain("INSUFFICIENT_LESSON_COVERAGE");
      expect(metricCodes).toContain("MISSING_WAVE_RECEIPT");
      expect(metricCodes).toContain("STATIC_DEAD_SURFACE_IDLE_DELTA_ZERO");
      expect(metricCodes).toContain("FORBIDDEN_DISPLAY_FONT");
      expect(metricCodes).toContain("BRAND_HUE_DRIFT");

      // Adversarial 3: Direct import call triggers NON_MCP_TRANSPORT
      const directProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-direct-"));
      try {
        executeMcpTool(
          "de-patch-dom",
          { html: surfaceHtml, patches: [] },
          { rootDir: directProj, surface: "website", waveId: "wave-2a-web" }
        );
        const nonMcpRes = qcLiveMotion(
          { html: surfaceHtml, verifyHmac: true, requireMcpTransport: true },
          { rootDir: directProj }
        );
        expect(nonMcpRes.passed).toBe(false);
        expect(nonMcpRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("NON_MCP_TRANSPORT");
      } finally {
        fs.rmSync(directProj, { recursive: true, force: true });
      }

      // Adversarial 4: Tamper resourceReads OR forged unsigned session without verifyHmac:true on requireSurfaceWaveReceipts
      const statePath = path.join(tmpProj, ".cowok-design/session-state.json");
      const origState = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const forgedResourceState = structuredClone(origState);
      forgedResourceState.resourceReads.push({
        ts: Date.now(),
        uri: "cowok://design-craft/skills/forged",
        kind: "skill",
        slug: "forged",
        hmac: "f".repeat(64),
      });
      fs.writeFileSync(statePath, JSON.stringify(forgedResourceState, null, 2), "utf8");
      const resourceSpoofRes = qcLiveMotion(
        {
          html: surfaceHtml,
          requireSurfaceWaveReceipts: { surface: "website", waveId: "wave-2a-web", requiredTools: ["de-patch-dom"] },
        },
        { rootDir: tmpProj }
      );
      expect(resourceSpoofRes.passed).toBe(false);
      expect(resourceSpoofRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("INVALID_RECEIPT_HMAC");

      // Adversarial 5: Tamper receipt -> INVALID_RECEIPT_HMAC
      const tampered = structuredClone(origState);
      tampered.receipts[0].tool = "forged-tool";
      fs.writeFileSync(statePath, JSON.stringify(tampered, null, 2), "utf8");
      const spoofRes = qcLiveMotion({ html: surfaceHtml, verifyHmac: true }, { rootDir: tmpProj });
      expect(spoofRes.passed).toBe(false);
      expect(spoofRes.issues.map((i: { ruleId: string }) => i.ruleId)).toContain("INVALID_RECEIPT_HMAC");
    } finally {
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });

  it("P1-1 & P1-2: jails orchestrator projectDir/symlinks, blocks dangling symlinks in server.mjs, and rejects bad HMAC keys", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-jail-"));
    try {
      const proj = path.join(tmpRoot, "proj");
      fs.mkdirSync(path.join(proj, ".cowok-design/specs"), { recursive: true });
      fs.mkdirSync(path.join(proj, ".cowok-design/spine"), { recursive: true });

      const expectJailCode = (fn: () => unknown, expectedCode: string) => {
        try {
          fn();
          expect.unreachable(`Expected PathJailError code '${expectedCode}'`);
        } catch (err) {
          expect((err as { code?: string }).code).toBe(expectedCode);
        }
      };

      // Orchestrator rejects traversal & absolute escape when rootDir jail is provided
      expectJailCode(
        () => buildWaveOrchestrationBundle({ wave: "wave-1", projectDir: "../escape", rootDir: proj }),
        "TRAVERSAL_BLOCKED"
      );
      expectJailCode(
        () => buildWaveOrchestrationBundle({ wave: "wave-1", projectDir: "/etc", rootDir: proj }),
        "ABSOLUTE_ESCAPE"
      );

      // MCP prompts/get rejects traversal via JSON-RPC
      const promptEscape = handleJsonRpcRequest(
        { jsonrpc: "2.0", id: 88, method: "prompts/get", params: { name: "wave-1", arguments: { projectDir: "../../etc" } } },
        { rootDir: proj }
      );
      expect(promptEscape?.error?.code).toBe(-32602);

      // Dangling symlink in specs/ fails closed with SYMLINK_BLOCKED across orchestrator & server
      const danglingSpec = path.join(proj, ".cowok-design/specs/99_DANGLING.md");
      fs.symlinkSync(path.join(tmpRoot, "nonexistent-target.md"), danglingSpec);
      expectJailCode(() => inspectProjectSpineAndSpecs(proj, proj), "SYMLINK_BLOCKED");
      expectJailCode(() => listResourceDefinitions({ rootDir: proj }), "SYMLINK_BLOCKED");
      expectJailCode(
        () => readResourceByUri("cowok://projects/current/specs/99_DANGLING.md", { rootDir: proj }),
        "SYMLINK_BLOCKED"
      );
      fs.unlinkSync(danglingSpec);

      // Dangling symlink in spine/motion-spine.json also fails closed
      const danglingSpine = path.join(proj, ".cowok-design/spine/motion-spine.json");
      fs.symlinkSync(path.join(tmpRoot, "nonexistent-spine.json"), danglingSpine);
      expectJailCode(() => inspectProjectSpineAndSpecs(proj, proj), "SYMLINK_BLOCKED");
      fs.unlinkSync(danglingSpine);

      // P1-2: Reject short/empty/non-hex .session-hmac.key in both deLockSpine and executeMcpTool (never swallowed)
      fs.writeFileSync(path.join(proj, ".cowok-design/.session-hmac.key"), "short-non-hex\n", "utf8");
      expectJailCode(
        () =>
          deLockSpine(
            { projectName: "Bad Key", components: [{ id: "card" }], commonBehaviors: [{ id: "press" }] },
            { rootDir: proj }
          ),
        "INVALID_HMAC_KEY"
      );
      expectJailCode(
        () => executeMcpTool("de-tokens-oklch", { themeModes: ["night"] }, { rootDir: proj }),
        "INVALID_HMAC_KEY"
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("AC-06: orchestrate builds 5-Slot wave bundle and audit-run computes behavioral scorecard & detects foreign drift", async () => {
    const tmpProj = fs.mkdtempSync(path.join(os.tmpdir(), "dc-harness-orch-audit-"));
    try {
      const orchWave1 = runOrchestrateCommand({ wave: "wave-1", project: tmpProj, format: "json" });
      expect(orchWave1.ok).toBe(true);
      expect(orchWave1.slots.slot1_roleContract.scopeFence.forbiddenSkillNamespaces).toContain("ckm:*");
      expect(orchWave1.slots.slot1_roleContract.scopeFence.forbiddenSkillDirectories).toContain(".agent/skills/*");
      const lessonIds = orchWave1.slots.slot4_rankedMandatoryLessons.map((l: { id: string }) => l.id);
      expect(lessonIds).toEqual(expect.arrayContaining(["14", "15", "16", "18", "19", "20"]));
      expect(orchWave1.slots.slot5_waveTargetAndGate.perWaveGate.verifyHmac).toBe(true);

      const orchMdCli = await runCliAsync(["orchestrate", "--wave", "wave-2a-web", "--project", tmpProj, "--format", "md"]);
      expect(orchMdCli.code).toBe(0);
      expect(orchMdCli.stdout).toContain("Slot 1");
      expect(orchMdCli.stdout).toContain("Slot 4");
      expect(orchMdCli.stdout).toContain("ckm:*");

      const wave1Bundle = runOrchestrateCommand({ wave: "wave-1", project: tmpProj, format: "json" });
      const readReqs = [
        ...wave1Bundle.slots.slot2_mandatorySkills.map((s: { uri: string }, idx: number) => ({
          jsonrpc: "2.0",
          id: 100 + idx,
          method: "resources/read",
          params: { uri: s.uri },
        })),
        ...wave1Bundle.slots.slot4_rankedMandatoryLessons.map((l: { uri: string }, idx: number) => ({
          jsonrpc: "2.0",
          id: 200 + idx,
          method: "resources/read",
          params: { uri: l.uri },
        })),
        {
          jsonrpc: "2.0",
          id: 300,
          method: "tools/call",
          params: {
            name: "de-lock-spine",
            arguments: {
              projectName: "Scorecard Studio",
              themeModes: ["night"],
              components: [{ id: "card" }],
              commonBehaviors: [{ id: "tactile-press" }],
            },
            _meta: { waveId: "wave-1", agentRole: "brand-stylist", surface: "spine" },
          },
        },
        {
          jsonrpc: "2.0",
          id: 301,
          method: "tools/call",
          params: {
            name: "de-compile-motion",
            arguments: { archetype: "reveal-up", surface: "website" },
            _meta: { waveId: "wave-1", agentRole: "creative-motion-agent", surface: "website" },
          },
        },
      ];
      await sendMcpStdioRequests(tmpProj, readReqs);

      const cleanAudit = runAuditRunCommand({ project: tmpProj, wave: "wave-1" });
      expect(cleanAudit.ok).toBe(true);
      expect(cleanAudit.skill_read_coverage).toBe(1);
      expect(cleanAudit.lesson_read_coverage).toBe(1);
      expect(cleanAudit.agent_role_coverage).toBe(1);
      expect(cleanAudit.mcp_protocol_ratio).toBe(1);
      expect(cleanAudit.hmacValid).toBe(true);
      expect(cleanAudit.foreign_skill_drift_events).toEqual([]);
      expect(cleanAudit.perSurfaceReceipts.spine.count).toBeGreaterThanOrEqual(1);

      const transcriptPath = path.join(tmpProj, "agent-transcript.log");
      fs.writeFileSync(
        transcriptPath,
        [
          "Scope Fence: Never invoke ckm:* skills or read .agent/skills/*.",
          "Used workspace helper .agent/skills/run-workflow/SKILL.md",
        ].join("\n"),
        "utf8"
      );
      const safeScopeAudit = runAuditRunCommand({ project: tmpProj, wave: "wave-1", transcript: transcriptPath });
      expect(safeScopeAudit.ok).toBe(true);
      expect(safeScopeAudit.foreign_skill_drift_events).toEqual([]);
      expect(safeScopeAudit.receiptCount).toBeGreaterThanOrEqual(1);
      expect(safeScopeAudit.resourceReadCount).toBeGreaterThanOrEqual(1);

      // Fail closed when HTML imports a relative ES module via <script type="module"> (broken under file:// CORS)
      const corsTrapQc = qcLiveMotion(
        {
          html: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body><style>@media (prefers-reduced-motion: reduce){}</style><script type="module">import { x } from "../.cowok-design/spine/climax-fx.js";</script></body></html>`,
        },
        { rootDir: tmpProj }
      );
      expect(corsTrapQc.passed).toBe(false);
      expect(corsTrapQc.issues.map((i: { ruleId: string }) => i.ruleId)).toContain(
        "FILE_PROTOCOL_ES_MODULE_CORS_TRAP"
      );

      fs.writeFileSync(
        transcriptPath,
        "Loaded ckm:frontend-design and read .agent/skills/ui-ux-pro-max/SKILL.md\n",
        "utf8"
      );
      const driftCli = await runCliAsync([
        "audit-run",
        "--project",
        tmpProj,
        "--wave",
        "wave-1",
        "--transcript",
        transcriptPath,
      ]);
      expect(driftCli.code).not.toBe(0);
      const driftJson = JSON.parse(driftCli.stdout);
      expect(driftJson.ok).toBe(false);
      expect(driftJson.foreign_skill_drift_events.length).toBeGreaterThanOrEqual(2);
    } finally {
      fs.rmSync(tmpProj, { recursive: true, force: true });
    }
  });
});
