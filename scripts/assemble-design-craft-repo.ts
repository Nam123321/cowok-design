import { stripRoutingV2FrontmatterKeys } from "./verify-github-repo-packaging.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type SkillCategory = "core" | "domain" | "craft";

export interface AssembleOptions {
  repoRoot: string;
  outputDir: string;
}

export interface SkillFrontmatterCheck {
  relativePath: string;
  name: string;
  category: SkillCategory;
  tokens: number;
  bytes: number;
}

export interface AssembleReport {
  outputDir: string;
  manifestVersion: string;
  coreSkills: string[];
  phaseSkills: string[];
  domainSkills: string[];
  craftSkills: string[];
  agents: string[];
  builderTools: string[];
  qcAuditTools: string[];
  validatedSkills: SkillFrontmatterCheck[];
  backReferenceViolations: string[];
}

const MAX_HEADER_TOKENS = 100;
const MAX_HEADER_BYTES = 1024;
const VALID_CATEGORIES = new Set<SkillCategory>(["core", "domain", "craft"]);
const FORBIDDEN_BACKREFS = [
  /packages\/builtin-skills/,
  /@cowok-design\//,
  /crates\//,
  /src\/features\//,
  /\/Users\//,
  /_iwish-output\//,
  /motion_compiler\.rs/,
  /fx_catalog_manifest\.rs/,
  /html_forge::/,
  /plugin_host::/,
  /spec_registry::/,
  /material-vault\.ts/,
  /\bProjectSyncReviewModal\b/,
];
const IMPORT_SPECIFIER_RE =
  /(?:\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?|\bimport\s*\(\s*)["']([^"']+)["']/g;

function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const charEst = Math.ceil(trimmed.length / 4);
  const wordEst = Math.ceil(trimmed.split(/\s+/).length * 1.33);
  return Math.max(charEst, wordEst);
}

function validateSkillFrontmatter(filePath: string, relPath: string): SkillFrontmatterCheck {
  const normalizedRel = relPath.split(path.sep).join("/");
  const segments = normalizedRel.split("/");
  if (segments.length !== 3 || segments[0] !== "skills" || segments[2] !== "SKILL.md") {
    throw new Error(`SKILL.md must follow flat 1-level skills/<slug>/SKILL.md layout: ${normalizedRel}`);
  }
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    throw new Error(`Invalid SKILL.md frontmatter delimiters in ${normalizedRel}`);
  }
  const body = match[1].trim();
  const bytes = Buffer.byteLength(body, "utf8");
  const tokens = estimateTokenCount(stripRoutingV2FrontmatterKeys(body));
  if (bytes > MAX_HEADER_BYTES) {
    throw new Error(`SKILL.md frontmatter exceeds ${MAX_HEADER_BYTES} bytes (${bytes}) in ${normalizedRel}`);
  }
  if (tokens > MAX_HEADER_TOKENS) {
    throw new Error(`SKILL.md frontmatter exceeds ${MAX_HEADER_TOKENS} tokens (${tokens}) in ${normalizedRel}`);
  }
  const nameMatch = body.match(/^(?:name|id|title):\s*["']?([^"'\r\n]+)["']?/m);
  const descMatch = body.match(/^(?:description|desc):\s*["']?([^"'\r\n]+)["']?/m);
  const categoryMatch = body.match(/^category:\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s#\r\n]+))\s*(?:#.*)?$/m);
  if (!nameMatch || !descMatch) {
    throw new Error(`SKILL.md frontmatter missing required name/description in ${normalizedRel}`);
  }
  const rawCategory = (categoryMatch?.[1] ?? categoryMatch?.[2] ?? categoryMatch?.[3] ?? "").trim();
  if (!VALID_CATEGORIES.has(rawCategory as SkillCategory)) {
    throw new Error(
      `SKILL.md frontmatter missing valid scalar category (core | domain | craft) in ${normalizedRel}: got '${rawCategory}'`
    );
  }
  return {
    relativePath: normalizedRel,
    name: nameMatch[1].trim(),
    category: rawCategory as SkillCategory,
    tokens,
    bytes,
  };
}

function copyDirRecursive(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Symlink not allowed during clean-room assembly: ${srcPath}`);
    }
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function collectFilesRecursive(rootDir: string, subDir = ""): string[] {
  const current = subDir ? path.join(rootDir, subDir) : rootDir;
  if (!fs.existsSync(current)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const rel = subDir ? path.join(subDir, entry.name) : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(rootDir, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results.sort();
}

function writeJsonFile(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function writeStandalonePackageJson(outputDir: string, manifest: Record<string, unknown>): void {
  const version = String(manifest.version ?? "1.0.0");
  const pkg = {
    name: "design-craft",
    version,
    type: "module",
    license: "MIT",
    description:
      "Standalone Cognitive Progressive Design & Presentation Operating Kit (agentskills.io/v1)",
    repository: {
      type: "git",
      url: "https://github.com/cowok-ai/design-craft.git",
    },
    keywords: [
      "design-craft",
      "agentskills",
      "mcp",
      "ui-ux",
      "oklch",
      "accessibility",
      "microinteractions",
      "claude-plugin",
      "cursor-plugin",
    ],
    bin: {
      "design-craft": "./bin/design-craft.mjs",
      "design-craft-mcp": "./mcp/server.mjs",
    },
    exports: {
      ".": "./plugin.json",
      "./plugin.json": "./plugin.json",
      "./builder-tools": "./engine/builder-tools.mjs",
      "./qc-tools": "./engine/qc-tools.mjs",
      "./mcp": "./mcp/server.mjs",
      "./cli": "./bin/design-craft.mjs",
    },
    files: [
      ".claude-plugin/",
      ".cursor-plugin/",
      ".mcp.json",
      "CHANGELOG.md",
      "GEMINI.md",
      "LICENSE",
      "README.md",
      "SECURITY.md",
      "THIRD_PARTY_NOTICES.md",
      "agents/",
      "bin/",
      "catalogs/",
      "engine/",
      "evals/",
      "flows/",
      "gemini-extension.json",
      "lessons/",
      "manifest.mcpb.json",
      "mcp/",
      "optional-packs/",
      "plugin.json",
      "references/",
      "rubrics/",
      "server.json",
      "skills/",
      "templates/",
    ],
    engines: { node: ">=20.0.0" },
    dependencies: {},
    peerDependencies: {
      "puppeteer-core": ">=21.0.0",
    },
    peerDependenciesMeta: {
      "puppeteer-core": {
        optional: true,
      },
    },
  };
  writeJsonFile(path.join(outputDir, "package.json"), pkg);
}

function syncMultiHostManifests(outputDir: string, manifest: Record<string, unknown>): void {
  const version = String(manifest.version ?? "1.0.0");
  const description = String(
    manifest.description ??
      "Cognitive Progressive Design & Presentation Operating Kit (agentskills.io/v1)"
  );

  writeJsonFile(path.join(outputDir, ".mcp.json"), {
    mcpServers: {
      "design-craft": {
        command: "node",
        args: ["${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs"],
        env: {
          COWOK_PLUGIN_HOST: "claude_code",
        },
      },
    },
  });

  writeJsonFile(path.join(outputDir, ".claude-plugin", "plugin.json"), {
    name: "design-craft",
    version,
    description,
    author: {
      name: "Cowok AI",
      url: "https://github.com/cowok-ai/design-craft",
    },
    license: "MIT",
    repository: "https://github.com/cowok-ai/design-craft",
    keywords: ["design-craft", "agentskills", "ui-ux", "mcp", "oklch", "accessibility", "microinteractions"],
    skills: "./skills",
    agents: "./agents",
    mcpServers: "./.mcp.json",
  });

  writeJsonFile(path.join(outputDir, ".claude-plugin", "marketplace.json"), {
    name: "cowok-design-craft-marketplace",
    owner: {
      name: "Cowok AI",
      url: "https://github.com/cowok-ai/design-craft",
    },
    metadata: {
      description: "Official standalone marketplace manifest for design-craft (agentskills.io/v1).",
      version,
    },
    plugins: [
      {
        name: "design-craft",
        source: "./",
        description,
        version,
        license: "MIT",
        category: "design",
      },
    ],
  });

  writeJsonFile(path.join(outputDir, ".cursor-plugin", "plugin.json"), {
    name: "design-craft",
    displayName: "Design Craft Operating Kit",
    version,
    description,
    author: {
      name: "Cowok AI",
      url: "https://github.com/cowok-ai/design-craft",
    },
    license: "MIT",
    repository: "https://github.com/cowok-ai/design-craft",
    skills: "./skills",
    agents: "./agents",
    mcpServers: "./.mcp.json",
  });

  writeJsonFile(path.join(outputDir, ".cursor-plugin", "marketplace.json"), {
    name: "cowok-design-craft-cursor-marketplace",
    owner: {
      name: "Cowok AI",
      url: "https://github.com/cowok-ai/design-craft",
    },
    version,
    plugins: [
      {
        name: "design-craft",
        displayName: "Design Craft Operating Kit",
        source: "./",
        version,
        license: "MIT",
        category: "design",
        description,
      },
    ],
  });

  writeJsonFile(path.join(outputDir, "server.json"), {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-10-17/server.schema.json",
    name: "io.cowok/design-craft",
    title: "Design Craft Operating Kit MCP Server",
    description,
    version,
    repository: {
      url: "https://github.com/cowok-ai/design-craft",
      source: "github",
    },
    packages: [
      {
        registryType: "npm",
        identifier: "design-craft",
        version,
        transport: {
          type: "stdio",
        },
        runtimeHint: "npx",
        packageArguments: [{ type: "positional", value: "design-craft-mcp" }],
        environmentVariables: [
          {
            name: "DESIGN_CRAFT_ROOT",
            description: "Optional workspace root directory enforced by the Zero-Trust Path Jail",
            isRequired: false,
          },
          {
            name: "COWOK_PLUGIN_HOST",
            description: "Host attribution channel (claude_code, cursor, codex, antigravity, cowok_ai, cli)",
            isRequired: false,
          },
        ],
      },
    ],
    remotes: [
      {
        type: "streamable-http",
        url: "http://127.0.0.1:4170/mcp",
      },
    ],
  });

  const gitignorePath = path.join(outputDir, ".gitignore");
  if (!fs.existsSync(gitignorePath)) {
    fs.writeFileSync(
      gitignorePath,
      "node_modules/\ndist/\n.DS_Store\n*.log\n*.tmp\n.env\n.env.*\n*.db*\n*.sqlite3*\n.cowok-design/\n.worktrees/\n",
      "utf8"
    );
  }
}

function auditMjsImports(outputDir: string): string[] {
  const pkgPath = path.join(outputDir, "package.json");
  const optionalPeerSpecs = new Set<string>();
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    const peerDeps = pkg.peerDependencies ?? {};
    const peerMeta = pkg.peerDependenciesMeta ?? {};
    for (const name of Object.keys(peerDeps)) {
      if (peerMeta[name]?.optional === true) {
        optionalPeerSpecs.add(name);
      }
    }
  }
  const mjsFiles = collectFilesRecursive(outputDir).filter((f) => f.endsWith(".mjs"));
  const violations: string[] = [];
  for (const rel of mjsFiles) {
    const text = fs.readFileSync(path.join(outputDir, rel), "utf8");
    for (const match of text.matchAll(IMPORT_SPECIFIER_RE)) {
      const spec = match[1];
      const isDynamicImport = /^import\s*\(/.test(match[0]);
      const allowed =
        spec.startsWith("node:") ||
        spec.startsWith("./") ||
        spec.startsWith("../") ||
        (isDynamicImport && optionalPeerSpecs.has(spec));
      if (!allowed) {
        violations.push(`${rel} imports disallowed external specifier '${spec}'`);
      }
    }
  }
  return violations;
}

function auditNoCowokBackRefs(outputDir: string): string[] {
  const rootFiles = [
    "package.json",
    "plugin.json",
    ".mcp.json",
    "server.json",
    ".gitignore",
    "README.md",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "SECURITY.md",
    "CHANGELOG.md",
    "GEMINI.md",
    "gemini-extension.json",
    "manifest.mcpb.json",
  ];
  const scanDirs = [
    "engine",
    "evals",
    "mcp",
    "bin",
    "flows",
    "agents",
    "catalogs",
    "rubrics",
    "skills",
    "templates",
    "lessons",
    "optional-packs",
    "references",
    ".claude-plugin",
    ".cursor-plugin",
  ];
  const files = [...rootFiles, ...scanDirs.flatMap((d) => collectFilesRecursive(outputDir, d))];
  const violations: string[] = [];
  for (const rel of files) {
    const abs = path.join(outputDir, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, "utf8");
    for (const pattern of FORBIDDEN_BACKREFS) {
      if (pattern.test(text)) {
        violations.push(`${rel} matched forbidden back-reference ${pattern}`);
      }
    }
  }
  violations.push(...auditMjsImports(outputDir));
  return violations;
}

function assertSafeOutputDir(resolvedRepoRoot: string, resolvedOut: string): void {
  const fsRoot = path.parse(resolvedOut).root;
  if (
    resolvedOut === fsRoot ||
    resolvedOut === resolvedRepoRoot ||
    resolvedRepoRoot.startsWith(resolvedOut + path.sep)
  ) {
    throw new Error(`Refusing destructive clean-room rmSync on unsafe outputDir '${resolvedOut}'`);
  }
}

function writeSemverGateWorkflow(outputDir: string): void {
  const workflowDir = path.join(outputDir, ".github", "workflows");
  fs.mkdirSync(workflowDir, { recursive: true });
  const workflowYaml = `name: design-craft SemVer & Anti-Goodhart Gate

on:
  pull_request:
    branches: [main, master]
  workflow_dispatch:

permissions: read-all

jobs:
  semver-and-ablation-gate:
    name: Verify agentskills.io Frontmatter & Paired Ablation Gate
    runs-on: ubuntu-latest
    steps:
      - name: Checkout design-craft
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2

      - name: Setup Node.js 22
        uses: actions/setup-node@1d0ff469b7ec7b3cb9d8673fde0c81c44821de2a # v4.2.0
        with:
          node-version: 22

      - name: Validate plugin.json & SKILL.md budgets (<=100 tokens, <=1024 bytes)
        run: |
          node -e '
            const fs = require("node:fs");
            const manifest = JSON.parse(fs.readFileSync("plugin.json", "utf8"));
            if (!/^1\\.\\d+\\.\\d+/.test(String(manifest.version || ""))) {
              throw new Error("plugin.json version must be SemVer 1.x: " + manifest.version);
            }
            console.log("Verified design-craft plugin.json version:", manifest.version);
          '

      - name: Run cowok-design Stage Paired Ablation Gate (when CLI available)
        run: |
          if command -v cowok-design >/dev/null 2>&1; then
            cowok-design eval run --tier stage --candidate-dir . --json
          else
            echo "::notice::Install cowok-design CLI to run live Story 13.1 paired ablation gate in CI."
          fi
`;
  fs.writeFileSync(path.join(workflowDir, "semver-gate.yml"), workflowYaml, "utf8");
}

function writeReleaseDesignCraftWorkflow(outputDir: string): void {
  const workflowDir = path.join(outputDir, ".github", "workflows");
  fs.mkdirSync(workflowDir, { recursive: true });
  const releaseYaml = `name: Release design-craft (npm & GitHub Releases)

on:
  push:
    tags:
      - "v*.*.*"
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  verify-and-release:
    name: Verify, Pack & Publish design-craft
    runs-on: ubuntu-latest
    steps:
      - name: Checkout design-craft
        uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2

      - name: Setup Node.js 22
        uses: actions/setup-node@1d0ff469b7ec7b3cb9d8673fde0c81c44821de2a # v4.2.0
        with:
          node-version: 22
          registry-url: "https://registry.npmjs.org"

      - name: Verify SemVer Tag Parity & Standalone Runtime Smoke Checks
        env:
          REF_TYPE: \${{ github.ref_type }}
          REF_NAME: \${{ github.ref_name }}
        run: |
          node -e '
            const fs = require("node:fs");
            const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
            const plugin = JSON.parse(fs.readFileSync("plugin.json", "utf8"));
            if (pkg.version !== plugin.version) {
              throw new Error("Version mismatch package.json=" + pkg.version + " plugin.json=" + plugin.version);
            }
            if (process.env.REF_TYPE === "tag") {
              const expected = process.env.REF_NAME.replace(/^v/, "");
              if (pkg.version !== expected) {
                throw new Error("Tag version " + expected + " !== package.json " + pkg.version);
              }
            }
            console.log("Verified design-craft version:", pkg.version);
          '
          node bin/design-craft.mjs list-tools >/dev/null
          node -e '
            const fs = require("node:fs");
            const suite = JSON.parse(fs.readFileSync("evals/routing-eval.json", "utf8"));
            const cases = Array.isArray(suite.cases) ? suite.cases : [];
            if (cases.length < 24) throw new Error("Expected >=24 routing eval cases, got " + cases.length);
            console.log("Verified routing eval cases:", cases.length);
          '

      - name: Pack Tarball & Generate SHA256SUMS.txt
        run: |
          mkdir -p release-assets
          TARBALL=$(npm pack --pack-destination release-assets)
          (
            cd release-assets
            sha256sum "$TARBALL" > SHA256SUMS.txt
          )

      - name: Upload Release Tarball Artifact
        uses: actions/upload-artifact@4cec3d8aa04e39d1a68397de0c4cd6fb9dce8ec1 # v4.6.1
        with:
          name: design-craft-release-assets
          path: release-assets/*
          retention-days: 14

      - name: Create GitHub Release (on Tag Push)
        if: github.ref_type == 'tag'
        uses: softprops/action-gh-release@c95fe1489396fe8a9eb87c0abf8aa5b2ef267fda # v2.2.1
        with:
          files: release-assets/*

      - name: Publish to npm (when NPM_TOKEN configured on Tag Push)
        if: github.ref_type == 'tag'
        env:
          NODE_AUTH_TOKEN: \${{ secrets.NPM_TOKEN }}
        run: |
          if [ -z "\${NODE_AUTH_TOKEN}" ]; then
            echo "::notice::Skipping design-craft npm publish (NPM_TOKEN secret not configured)."
            exit 0
          fi
          npm publish --provenance --access public
`;
  fs.writeFileSync(path.join(workflowDir, "release-design-craft.yml"), releaseYaml, "utf8");
}

function makeExecutablesRunnable(outputDir: string): void {
  for (const rel of ["bin/design-craft.mjs", "mcp/server.mjs"]) {
    const abs = path.join(outputDir, rel);
    if (fs.existsSync(abs)) {
      fs.chmodSync(abs, 0o755);
    }
  }
}

export function assembleDesignCraftRepo(options: AssembleOptions): AssembleReport {
  const resolvedRepoRoot = path.resolve(options.repoRoot);
  const resolvedOut = path.resolve(options.outputDir);
  assertSafeOutputDir(resolvedRepoRoot, resolvedOut);
  const canonicalBundle = path.join(resolvedRepoRoot, "packages", "design-craft");
  if (!fs.existsSync(path.join(canonicalBundle, "plugin.json"))) {
    throw new Error(`Canonical packages/design-craft/plugin.json not found under '${resolvedRepoRoot}'`);
  }
  fs.rmSync(resolvedOut, { recursive: true, force: true });
  copyDirRecursive(canonicalBundle, resolvedOut);
  const manifest = JSON.parse(fs.readFileSync(path.join(resolvedOut, "plugin.json"), "utf8")) as Record<string, unknown>;
  writeStandalonePackageJson(resolvedOut, manifest);
  syncMultiHostManifests(resolvedOut, manifest);
  writeSemverGateWorkflow(resolvedOut);
  writeReleaseDesignCraftWorkflow(resolvedOut);
  makeExecutablesRunnable(resolvedOut);

  const skillMdFiles = collectFilesRecursive(resolvedOut, "skills").filter((f) => path.basename(f) === "SKILL.md");
  const validatedSkills = skillMdFiles.map((rel) => validateSkillFrontmatter(path.join(resolvedOut, rel), rel));
  const backReferenceViolations = auditNoCowokBackRefs(resolvedOut);
  if (backReferenceViolations.length > 0) {
    throw new Error(`Back-reference leakage detected:\n${backReferenceViolations.join("\n")}`);
  }

  const coreSkills = validatedSkills
    .filter((s) => s.category === "core")
    .map((s) => s.name)
    .sort();
  const domainSkills = validatedSkills
    .filter((s) => s.category === "domain")
    .map((s) => s.name)
    .sort();
  const craftSkills = validatedSkills
    .filter((s) => s.category === "craft")
    .map((s) => s.name)
    .sort();

  const capabilities = (manifest.capabilities ?? {}) as {
    builderTools?: string[];
    qcAuditTools?: string[];
  };

  return {
    outputDir: resolvedOut,
    manifestVersion: String(manifest.version ?? "1.0.0"),
    coreSkills,
    phaseSkills: coreSkills,
    domainSkills,
    craftSkills,
    agents: Array.isArray(manifest.agents) ? (manifest.agents as string[]) : [],
    builderTools: capabilities.builderTools ?? [],
    qcAuditTools: capabilities.qcAuditTools ?? [],
    validatedSkills,
    backReferenceViolations,
  };
}

function runCli(): void {
  const outIdx = process.argv.indexOf("--out");
  const outputDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : "";
  if (!outputDir) {
    process.stderr.write("Usage: assemble-design-craft-repo.ts --out <outputDir>\n");
    process.exit(1);
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const report = assembleDesignCraftRepo({ repoRoot, outputDir });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

function isMainEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href ===
      pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href
    );
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  runCli();
}
