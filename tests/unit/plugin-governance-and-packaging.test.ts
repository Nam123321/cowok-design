// @story 17.1
// @implements AC-01, AC-02, AC-04, AC-05, AC-06 (Flat 1-Level Verb-First Skills, 14 MCP Schemas, SuperAdmin Zero-Leak, Dual-Repo Packaging & 9-Locale Formatting Guardian)
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assembleDesignCraftRepo } from "../../scripts/assemble-design-craft-repo";
import { stripRoutingV2FrontmatterKeys } from "../../scripts/verify-github-repo-packaging.mjs";
import {
  COMMIT_SHA40_REGEX,
  isValidPinnedCommitOrTag,
  UpsertCatalogPluginRequestSchema,
} from "../../src/lib/validations/distribution-ops";
import { DiscoverOrInstallPluginRequestSchema } from "../../src/lib/validations/plugins";

const REPO_ROOT = path.resolve(__dirname, "../..");
const DESIGN_CRAFT_ROOT = path.join(REPO_ROOT, "packages", "design-craft");
const LOCALES = ["vi", "en", "zh", "ja", "ko", "fr", "es", "pt", "it"] as const;

function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const charEst = Math.ceil(trimmed.length / 4);
  const wordEst = Math.ceil(trimmed.split(/\s+/).length * 1.33);
  return Math.max(charEst, wordEst);
}

function extractFrontmatter(raw: string): string {
  const match = raw.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error("Missing YAML frontmatter");
  return match[1].trim();
}

function runCli(cliPath: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd,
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

describe("Story 17.1: Verb-First Skills, 14 MCP Schemas, SuperAdmin Zero-Leak, Dual-Repo Packaging & 9-Locale Formatting Guardian", () => {
  it("AC-01 & AC-02: enforces flat 1-level skills/<slug>/SKILL.md, 5 verb-first core skills, non-overlapping triad, and lesson 16 budget", () => {
    const skillsDir = path.join(DESIGN_CRAFT_ROOT, "skills");
    expect(fs.existsSync(path.join(skillsDir, "craft"))).toBe(false);
    expect(fs.existsSync(path.join(skillsDir, "domain-business"))).toBe(false);

    const skillDirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    expect(skillDirs.length).toBeGreaterThanOrEqual(21);
    const coreVerbFirst = [
      "frame-intent",
      "map-userflow",
      "direct-brand-style",
      "craft-screen",
      "verify-handoff",
    ];
    const triadSkills = ["simulate-user", "surface-unknowns", "guard-edge-cases"];

    for (const slug of [...coreVerbFirst, ...triadSkills]) {
      expect(skillDirs).toContain(slug);
    }

    const categories = new Map<string, string>();
    for (const slug of skillDirs) {
      const skillPath = path.join(skillsDir, slug, "SKILL.md");
      expect(fs.existsSync(skillPath), `Missing flat SKILL.md at skills/${slug}/SKILL.md`).toBe(true);
      const fm = extractFrontmatter(fs.readFileSync(skillPath, "utf8"));
      expect(estimateTokenCount(stripRoutingV2FrontmatterKeys(fm))).toBeLessThanOrEqual(100);
      expect(Buffer.byteLength(fm, "utf8")).toBeLessThanOrEqual(1024);
      const catMatch = fm.match(/^category:\s*["']?([^"'\r\n]+)["']?/m);
      expect(catMatch, `Missing scalar category in skills/${slug}/SKILL.md`).not.toBeNull();
      const cat = catMatch![1].trim();
      expect(["core", "domain", "craft"]).toContain(cat);
      categories.set(slug, cat);
    }

    for (const slug of coreVerbFirst) {
      expect(categories.get(slug)).toBe("core");
    }
    expect(categories.get("simulate-user")).toBe("domain");
    expect(categories.get("surface-unknowns")).toBe("domain");
    expect(categories.get("guard-edge-cases")).toBe("craft");

    // Distilled MIT micro-interactions lesson 16 obeys <= 400 chars / <= 100 tok / <= 1024 bytes scalar frontmatter
    const lesson16Path = path.join(DESIGN_CRAFT_ROOT, "lessons", "16-tactile-microinteractions.md");
    expect(fs.existsSync(lesson16Path)).toBe(true);
    const lesson16Fm = extractFrontmatter(fs.readFileSync(lesson16Path, "utf8"));
    expect(lesson16Fm.length).toBeLessThanOrEqual(400);
    expect(estimateTokenCount(lesson16Fm)).toBeLessThanOrEqual(100);
    expect(Buffer.byteLength(lesson16Fm, "utf8")).toBeLessThanOrEqual(1024);
    expect(lesson16Fm).toMatch(/^name:\s*/m);
    expect(lesson16Fm).toMatch(/^version:\s*/m);
    expect(lesson16Fm).toMatch(/^description:\s*/m);
    expect(lesson16Fm).toMatch(/^stage_affinity:\s*/m);
    expect(lesson16Fm).toMatch(/^token_cost_estimate:\s*\d+/m);
    expect(lesson16Fm).toMatch(/^user_guide_visible:\s*(true|false)/m);
  });

  it("AC-06 (GAP-DC-02): enforces 14 explicit MCP TOOL_INPUT_SCHEMAS with additionalProperties:false and full multi-host install", async () => {
    const serverPath = path.join(DESIGN_CRAFT_ROOT, "mcp", "server.mjs");
    const serverSource = fs.readFileSync(serverPath, "utf8");
    expect(serverSource).not.toMatch(/additionalProperties\s*:\s*true/);

    const mcpMod = await import("../../packages/design-craft/mcp/server.mjs");
    const listResp = mcpMod.handleJsonRpcRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });
    if (!listResp || !listResp.result) {
      throw new Error("expected tools/list response result");
    }
    const tools = listResp.result.tools as Array<{
      name: string;
      inputSchema: { type: string; additionalProperties: boolean; properties?: Record<string, unknown> };
    }>;
    expect(tools.length).toBeGreaterThanOrEqual(19);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.inputSchema.properties).toBeDefined();
    }

    const cliPath = path.join(DESIGN_CRAFT_ROOT, "bin", "design-craft.mjs");
    const targetSpecs = [
      { target: "claude", prefix: ".claude", agentFile: ".claude/agents/design-auditor.md" },
      { target: "cursor", prefix: ".cursor", agentFile: ".cursor/agents/design-auditor.md" },
      { target: "codex", prefix: ".codex", agentFile: ".codex/agents/design-auditor.toml" },
      { target: "antigravity", prefix: ".agents", agentFile: ".agents/agents/design-auditor.md" },
      { target: "cowok", prefix: ".cowok", agentFile: ".cowok/agents/design-auditor.md" },
      { target: "openclaw", prefix: "", agentFile: "agents/design-auditor.md" },
    ] as const;

    for (const spec of targetSpecs) {
      const outDir = fs.mkdtempSync(path.join(os.tmpdir(), `dc-171-install-${spec.target}-`));
      try {
        const res = await runCli(cliPath, ["install", "--target", spec.target, "--dir", outDir, "--json"], DESIGN_CRAFT_ROOT);
        expect(res.code, `install failed for ${spec.target}: ${res.stderr}`).toBe(0);
        const skillCheck = spec.prefix
          ? path.join(outDir, spec.prefix, "skills", "frame-intent", "SKILL.md")
          : path.join(outDir, "skills", "frame-intent", "SKILL.md");
        const flowCheck = spec.prefix
          ? path.join(outDir, spec.prefix, "flows", "cognitive-progressive.yaml")
          : path.join(outDir, "flows", "cognitive-progressive.yaml");
        const mcpCheck = path.join(outDir, ".mcp.json");

        expect(fs.existsSync(path.join(outDir, spec.agentFile)), `Missing agent for ${spec.target}`).toBe(true);
        expect(fs.existsSync(skillCheck), `Missing skills/ for ${spec.target}`).toBe(true);
        expect(fs.existsSync(flowCheck), `Missing flows/ for ${spec.target}`).toBe(true);
        expect(fs.existsSync(mcpCheck), `Missing .mcp.json for ${spec.target}`).toBe(true);

        const mcpRaw = fs.readFileSync(mcpCheck, "utf8");
        expect(mcpRaw).not.toMatch(/\/Users\//);
        const mcpJson = JSON.parse(mcpRaw);
        expect(mcpJson.mcpServers?.["design-craft"]).toBeDefined();
      } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
      }
    }
  });

  it("AC-04: verify-release-no-superadmin.mjs catches all 4 injected admin families in dist/ & binaries and passes on clean artifacts", async () => {
    const verifierMod = await import("../../scripts/verify-release-no-superadmin.mjs");

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cowok-zero-leak-171-"));
    try {
      const cleanDist = path.join(tmpRoot, "clean-dist");
      fs.mkdirSync(cleanDist, { recursive: true });
      fs.writeFileSync(
        path.join(cleanDist, "index.js"),
        `const routes = ["/api/v1/health", "/api/v1/distribution-ops/skills/catalog-manifest", "/api/v1/distribution-ops/experiments-manifest"];\n`,
        "utf8"
      );
      const cleanBin = path.join(tmpRoot, "harness-daemon-clean");
      fs.writeFileSync(
        cleanBin,
        Buffer.from("ELF\0/api/v1/health\0/api/v1/distribution-ops/skills/catalog-manifest\0", "utf8")
      );

      const cleanReport = verifierMod.verifyReleaseNoSuperAdmin({
        distDir: cleanDist,
        binaries: [cleanBin],
        checkBinary: true,
      });
      expect(cleanReport.ok).toBe(true);
      expect(cleanReport.violations).toEqual([]);

      // Inject leaks across all 4 admin families in dist/
      const distInjections = [
        { label: "SuperAdminPortalPage", snippet: "export function SuperAdminPortalPage() {}" },
        { label: "/api/v1/superadmin/", snippet: `fetch("/api/v1/superadmin/analytics/executive");` },
        { label: "/api/v1/admin/", snippet: `fetch("/api/v1/admin/tickets");` },
        { label: "/v1/admin/", snippet: `fetch("/v1/admin/releases/rollout");` },
        { label: "distribution-ops rollout", snippet: `fetch("/api/v1/distribution-ops/releases/rollout");` },
        { label: "distribution-ops catalog", snippet: `fetch("/api/v1/distribution-ops/skills/catalog");` },
        { label: "distribution-ops catalog bulk", snippet: `fetch("/api/v1/distribution-ops/skills/catalog/bulk");` },
        { label: "distribution-ops experiments", snippet: `fetch("/api/v1/distribution-ops/experiments");` },
        { label: "distribution-ops quarantine", snippet: `fetch("/api/v1/distribution-ops/skills/quarantine");` },
        { label: "distribution-ops licenses", snippet: `fetch("/api/v1/distribution-ops/licenses");` },
        { label: "distribution-ops audit-logs", snippet: `fetch("/api/v1/distribution-ops/audit-logs");` },
      ];

      for (const sample of distInjections) {
        const leakyDist = path.join(tmpRoot, `leaky-${sample.label.replace(/[^a-z0-9]/gi, "_")}`);
        fs.mkdirSync(leakyDist, { recursive: true });
        fs.writeFileSync(path.join(leakyDist, "bundle.js"), sample.snippet, "utf8");
        const report = verifierMod.scanDistDirectory(leakyDist);
        expect(report.ok, `Expected leak detection for ${sample.label}`).toBe(false);
        expect(report.violations.length).toBeGreaterThanOrEqual(1);
      }

      // Inject leaks across all 4 admin families in release binary buffer
      const binaryLeaks = [
        "/api/v1/admin/session",
        "/v1/admin/skills/catalog",
        "/api/v1/superadmin/telemetry",
        "/api/v1/distribution-ops/skills/quarantine",
      ];
      for (const leak of binaryLeaks) {
        const leakyBin = path.join(tmpRoot, `bin-${leak.replace(/[^a-z0-9]/gi, "_")}`);
        fs.writeFileSync(leakyBin, Buffer.from(`BIN_HEADER\0${leak}\0TRAILER`, "utf8"));
        const binReport = verifierMod.scanBinaryFile(leakyBin);
        expect(binReport.ok, `Expected binary leak detection for ${leak}`).toBe(false);
        expect(binReport.violations.length).toBeGreaterThanOrEqual(1);
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("AC-06: verify-github-repo-packaging.mjs verifies cowok-design root hygiene and clean-room assembled design-craft", async () => {
    const pkgVerifier = await import("../../scripts/verify-github-repo-packaging.mjs");

    // 1. Verify root cowok-design public packaging files & zero /Users/... leaks
    const cowokReport = pkgVerifier.verifyCowokDesignPackaging(REPO_ROOT, {
      skipGitTracked: true,
    });
    expect(cowokReport.violations).toEqual([]);
    expect(cowokReport.ok).toBe(true);

    // 2. Verify fail-closed git ls-files enforcement on synthetic git repo
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "cowok-pkg-verify-171-"));
    try {
      const synthRepo = path.join(tmpBase, "synth-cowok");
      fs.mkdirSync(path.join(synthRepo, ".github", "workflows"), { recursive: true });
      for (const rel of pkgVerifier.REQUIRED_COWOK_ROOT_FILES as string[]) {
        const src = path.join(REPO_ROOT, rel);
        const dst = path.join(synthRepo, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
      for (const rel of [
        ".iwish/references/project-agents-constitution.md",
        "specs/PROJECT_CONSTITUTION.md",
      ]) {
        const constitutionSrc = path.join(REPO_ROOT, ...rel.split("/"));
        if (fs.existsSync(constitutionSrc)) {
          const constitutionDst = path.join(synthRepo, ...rel.split("/"));
          fs.mkdirSync(path.dirname(constitutionDst), { recursive: true });
          fs.copyFileSync(constitutionSrc, constitutionDst);
        }
      }
      execFileSync("git", ["init", "-q"], { cwd: synthRepo });
      execFileSync("git", ["add", "-f", ...pkgVerifier.REQUIRED_COWOK_ROOT_FILES], { cwd: synthRepo });

      const cleanGitReport = pkgVerifier.verifyCowokDesignPackaging(synthRepo);
      expect(cleanGitReport.violations).toEqual([]);
      expect(cleanGitReport.ok).toBe(true);

      // Force-track a forbidden _iwish-output file and assert fail-closed rejection
      fs.mkdirSync(path.join(synthRepo, "_iwish-output"), { recursive: true });
      fs.writeFileSync(path.join(synthRepo, "_iwish-output", "secret-spec.md"), "internal\n", "utf8");
      execFileSync("git", ["add", "-f", "_iwish-output/secret-spec.md"], { cwd: synthRepo });

      const dirtyGitReport = pkgVerifier.verifyCowokDesignPackaging(synthRepo);
      expect(dirtyGitReport.ok).toBe(false);
      expect(dirtyGitReport.violations.some((v: { code: string }) => v.code === "FORBIDDEN_TRACKED_FILES")).toBe(true);

      // 3. Assemble clean-room design-craft and verify all multi-host manifests, docs & flat skills
      const assembledDir = path.join(tmpBase, "design-craft-dist");
      assembleDesignCraftRepo({ repoRoot: REPO_ROOT, outputDir: assembledDir });
      const dcReport = pkgVerifier.verifyDesignCraftPackaging(assembledDir, {
        requireMultiHostManifests: true,
      });
      expect(dcReport.violations).toEqual([]);
      expect(dcReport.ok).toBe(true);
      expect(dcReport.skillCount).toBeGreaterThanOrEqual(21);
      expect(dcReport.mcpSchemaCount).toBeGreaterThanOrEqual(14);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("AC-05 (/Formatting Guardian FG-1..FG-4): enforces 100% 9-locale parity for Story 17.1 keys and strict App.jsx SuperAdmin gate", () => {
    const enPath = path.join(REPO_ROOT, "src", "i18n", "locales", "en.json");
    const enJson = JSON.parse(fs.readFileSync(enPath, "utf8")) as {
      pluginGovernance?: Record<string, string>;
    };
    expect(enJson.pluginGovernance).toBeDefined();
    const expectedKeys = Object.keys(enJson.pluginGovernance!).sort();
    expect(expectedKeys.length).toBeGreaterThanOrEqual(12);
    expect(expectedKeys).toEqual(
      expect.arrayContaining([
        "gateNotQuarantinedDenied",
        "gateLicenseTierDenied",
        "gateWorkspaceRbacDenied",
        "gateCapabilityLeaseDenied",
        "quarantineReasonLabel",
        "licenseTierRequiredLabel",
        "workspaceRoleRequiredLabel",
        "microinteractionsCatalogTitle",
      ])
    );

    const rawCurrencyRe = /[$€£¥₫]/;
    for (const locale of LOCALES) {
      const localePath = path.join(REPO_ROOT, "src", "i18n", "locales", `${locale}.json`);
      const parsed = JSON.parse(fs.readFileSync(localePath, "utf8")) as {
        pluginGovernance?: Record<string, string>;
      };
      expect(parsed.pluginGovernance, `Missing pluginGovernance in ${locale}.json`).toBeDefined();
      const keys = Object.keys(parsed.pluginGovernance!).sort();
      expect(keys, `Key mismatch in ${locale}.json`).toEqual(expectedKeys);
      for (const [key, value] of Object.entries(parsed.pluginGovernance!)) {
        expect(typeof value).toBe("string");
        expect(value.trim().length, `Empty value for ${locale}.pluginGovernance.${key}`).toBeGreaterThan(0);
        expect(
          rawCurrencyRe.test(value),
          `Raw currency symbol forbidden in ${locale}.pluginGovernance.${key}`
        ).toBe(false);
      }
    }

    // Verify src/App.jsx compile-time gate and zero .toLocaleString()
    const appSource = fs.readFileSync(path.join(REPO_ROOT, "src", "App.jsx"), "utf8");
    expect(appSource).toContain('import.meta.env.VITE_ENABLE_CLOUD_ADMIN === "true"');
    expect(appSource).not.toContain("VITE_ENABLE_ADMIN_PORTAL");
    expect(appSource).not.toContain(".toLocaleString(");
  });

  it("R2 Audit Remediation (P1-1, P1-2): enforces strict lowercase 40-char Git SHA pinning on GitHub plugin schemas", () => {
    const validSha = "a31edee26ceec7c935169185c9785c0b10412468";
    const upperSha = validSha.toUpperCase();
    const baseManifest = { name: "dash-skill", version: "1.0.0", description: "Dashboard craft" };

    // P1-1: DiscoverOrInstallPluginRequestSchema fails closed for GitHub without lowercase 40-char SHA
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "dash-skill",
        sourceType: "github",
        sourceRepoUrl: "https://github.com/abdiraimov-otabek/dashboard-design-skill",
        manifest: baseManifest,
      }).success
    ).toBe(false);
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "dash-skill",
        sourceType: "github",
        sourceRepoUrl: "https://github.com/abdiraimov-otabek/dashboard-design-skill",
        pinnedCommitSha: upperSha,
        manifest: baseManifest,
      }).success
    ).toBe(false);
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "dash-skill",
        sourceType: "github",
        sourceRepoUrl: "https://github.com/abdiraimov-otabek/dashboard-design-skill",
        pinnedCommitSha: "v1.0.0",
        manifest: baseManifest,
      }).success
    ).toBe(false);
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "dash-skill",
        sourceType: "github",
        sourceRepoUrl: "https://github.com/abdiraimov-otabek/dashboard-design-skill",
        pinnedCommitSha: validSha,
        manifest: baseManifest,
      }).success
    ).toBe(true);
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "dash-skill",
        sourceType: "github",
        sourceRepoUrl: "https://github.com/abdiraimov-otabek/dashboard-design-skill",
        commitSha: validSha,
        manifest: baseManifest,
      }).success
    ).toBe(true);
    expect(
      DiscoverOrInstallPluginRequestSchema.safeParse({
        projectId: "proj-1",
        pluginSlug: "local-skill",
        sourceType: "local",
        sourceRepoUrl: "local://skills/local-skill",
        manifest: baseManifest,
      }).success
    ).toBe(true);

    // P1-2: distribution-ops COMMIT_SHA40_REGEX & isValidPinnedCommitOrTag reject tags & uppercase hex
    expect(COMMIT_SHA40_REGEX.test(validSha)).toBe(true);
    expect(COMMIT_SHA40_REGEX.test(upperSha)).toBe(false);
    expect(isValidPinnedCommitOrTag(validSha)).toBe(true);
    expect(isValidPinnedCommitOrTag(upperSha)).toBe(false);
    expect(isValidPinnedCommitOrTag("v1.0.0")).toBe(false);
    expect(isValidPinnedCommitOrTag("main")).toBe(false);
    expect(
      UpsertCatalogPluginRequestSchema.safeParse({
        pluginId: "gh-tag-fail",
        sourceKind: "RECOMMENDED_GITHUB",
        lifecycleStatus: "PROCESSING",
        repoUrl: "https://github.com/cowok-design/plugin",
        pinnedCommitSha: "v1.0.0",
        reason: "Tag must be rejected",
      }).success
    ).toBe(false);
    expect(
      UpsertCatalogPluginRequestSchema.safeParse({
        pluginId: "gh-upper-fail",
        sourceKind: "RECOMMENDED_GITHUB",
        lifecycleStatus: "PROCESSING",
        repoUrl: "https://github.com/cowok-design/plugin",
        pinnedCommitSha: upperSha,
        reason: "Uppercase hex must be rejected",
      }).success
    ).toBe(false);
  });

  it("R2 Audit Remediation (P2-1, P2-2): reconciles THIRD_PARTY_NOTICES SPDX parity and 9 canonical Living Spec filenames", () => {
    // P2-1: Parse repo -> SPDX license tables from both THIRD_PARTY_NOTICES.md files
    const parseNotices = (raw: string): Map<string, string> => {
      const map = new Map<string, string>();
      for (const line of raw.split(/\r?\n/)) {
        if (!line.startsWith("|")) continue;
        const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
        if (cells.length < 3) continue;
        const repo = cells[1].replace(/^`|`$/g, "");
        if (!repo.startsWith("https://github.com/")) continue;
        map.set(repo, cells[2]);
      }
      return map;
    };

    const rootNotices = fs.readFileSync(path.join(REPO_ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
    const dcNotices = fs.readFileSync(path.join(DESIGN_CRAFT_ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
    const rootMap = parseNotices(rootNotices);
    const dcMap = parseNotices(dcNotices);

    expect(rootMap.get("https://github.com/google-gemini/demolab")).toBe("Apache-2.0");
    expect(dcMap.get("https://github.com/google-gemini/demolab")).toBe("Apache-2.0");
    expect(rootMap.get("https://github.com/Tejashmakwana/motionmaxxing")).toBe("Apache-2.0");
    expect(dcMap.get("https://github.com/Tejashmakwana/motionmaxxing")).toBe("Apache-2.0");
    for (const [repo, dcLicense] of dcMap.entries()) {
      if (rootMap.has(repo)) {
        expect(dcLicense, `SPDX mismatch for ${repo}`).toBe(rootMap.get(repo));
      }
    }
    expect(dcNotices).not.toContain("non-MIT");
    expect(dcNotices).toContain("### Apache License 2.0 Summary");

    // P2-2: Canonical 9 Living Spec filenames across AGENTS.md & packages/design-craft/**
    const canonical9 = [
      "01_PRODUCT_BRIEF.md",
      "02_BRAND_IDENTITY.md",
      "03_UX_FLOW.md",
      "04_DESIGN_TOKENS.md",
      "05_SCREEN_SPECS.md",
      "06_DATA_CONTRACT.md",
      "07_COMPONENT_REGISTRY.md",
      "08_INTERACTION_STATES.md",
      "09_QA_ACCEPTANCE.md",
    ];
    const staleSpecRe =
      /\b(?:02_USERFLOW_GRAPH|02_USERFLOW_E2E|03_BRAND_AND_TOKENS|03_SCREEN_INVENTORY|03_USERFLOW_E2E|04_INFORMATION_ARCHITECTURE|04_UX_PATTERNS|05_COMPONENT_CONTRACTS|05_BRAND_TOKENS|06_INTERACTION_AND_MOTION|06_SCREENS_AND_STATES|06_FE_DATA_CONTRACT|07_DATA_AND_COPY|07_MICROCOPY_I18N|08_RESPONSIVE_AND_A11Y|08_DATA_CONTRACT_FE|09_DECISION_LOG_AND_QA)\.(?:md|ts)\b/;

    const agentsMd = fs.readFileSync(path.join(REPO_ROOT, "AGENTS.md"), "utf8");
    const constitutionParts = [agentsMd];
    const constitutionFiles: string[] = [];
    for (const rel of [
      ".iwish/references/project-agents-constitution.md",
      "specs/PROJECT_CONSTITUTION.md",
    ]) {
      const abs = path.join(REPO_ROOT, ...rel.split("/"));
      if (fs.existsSync(abs)) {
        expect(agentsMd).toContain(rel);
        constitutionFiles.push(abs);
        constitutionParts.push(fs.readFileSync(abs, "utf8"));
      }
    }
    const agentsConstitution = constitutionParts.join("\n");
    const surfaceUnknownsMd = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "skills", "surface-unknowns", "SKILL.md"),
      "utf8"
    );
    const verifyHandoffMd = fs.readFileSync(
      path.join(DESIGN_CRAFT_ROOT, "skills", "verify-handoff", "SKILL.md"),
      "utf8"
    );
    for (const specName of canonical9) {
      expect(agentsConstitution, `AGENTS.md missing ${specName}`).toContain(specName);
      expect(surfaceUnknownsMd, `surface-unknowns missing ${specName}`).toContain(specName);
    }
    for (const tier1Spec of ["PROJECT_CONTEXT.md", "BRAND_IDENTITY.md", "DESIGN_TOKENS.md", "PATTERN_LIBRARY.md"]) {
      expect(agentsConstitution, `AGENTS.md missing Tier-1 ${tier1Spec}`).toContain(`.cowok-design/specs/${tier1Spec}`);
      expect(verifyHandoffMd, `verify-handoff missing Tier-1 ${tier1Spec}`).toContain(tier1Spec);
    }
    for (const tier2Spec of ["BLUEPRINT.md", "SURFACE_SPECS.md", "DATA_CONTRACT.md", "CRAFT_AND_INTERACTION.md", "QA_AND_BINDING.md"]) {
      expect(verifyHandoffMd, `verify-handoff missing Tier-2 ${tier2Spec}`).toContain(tier2Spec);
    }

    const syncedFiles = [
      path.join(REPO_ROOT, "AGENTS.md"),
      ...constitutionFiles,
      path.join(DESIGN_CRAFT_ROOT, "flows", "cognitive-progressive.yaml"),
      path.join(DESIGN_CRAFT_ROOT, "skills", "surface-unknowns", "SKILL.md"),
      path.join(DESIGN_CRAFT_ROOT, "skills", "map-userflow", "SKILL.md"),
      path.join(DESIGN_CRAFT_ROOT, "skills", "direct-brand-style", "SKILL.md"),
      path.join(DESIGN_CRAFT_ROOT, "skills", "verify-handoff", "SKILL.md"),
      path.join(DESIGN_CRAFT_ROOT, "agents", "flow-architect.md"),
      path.join(DESIGN_CRAFT_ROOT, "agents", "brand-stylist.md"),
      path.join(DESIGN_CRAFT_ROOT, "agents", "ui-crafter.md"),
      path.join(DESIGN_CRAFT_ROOT, "agents", "design-auditor.md"),
      path.join(DESIGN_CRAFT_ROOT, "agents", "design-orchestrator.md"),
      path.join(DESIGN_CRAFT_ROOT, "lessons", "12-responsive-a11y-and-complete-handoff.md"),
    ];
    for (const filePath of syncedFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `Stale spec filename in ${filePath}`).not.toMatch(staleSpecRe);
    }
  });
});
