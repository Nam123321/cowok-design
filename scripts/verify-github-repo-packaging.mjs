#!/usr/bin/env node
/**
 * Story 17.1 (AC-06, GAP-DC-01..04, GAP-CD-01..04):
 * Dual-Repo GitHub Packaging Fail-Closed Verifier for `cowok-design` and `design-craft`.
 *
 * Verifies:
 *   1. `cowok-design` monorepo:
 *      - Required public GitHub root files & workflows present and non-empty.
 *      - `.gitignore` excludes internal dev/state paths while allowing tracked `/AGENTS.md`.
 *      - `git ls-files` has ZERO tracked `_iwish-output/`, `.agent/`, `.agents/`, `.iwish/`,
 *        `.worktrees/`, `*.db*`, `.env*` (except `.env.example`).
 *      - ZERO local host paths (`/Users/...`) in public root docs & `packages/design-craft/`.
 *   2. `design-craft` standalone package (`packages/design-craft` and/or `--design-craft-dir`):
 *      - Flat 1-level `skills/<slug>/SKILL.md` with scalar `category: core | domain | craft`,
 *        `<= 100` estimated tokens, `<= 1,024` bytes.
 *      - `lessons/*.md` frontmatter `<= 400` chars, `<= 100` tokens, `<= 1,024` bytes.
 *      - Explicit MCP `TOOL_INPUT_SCHEMAS` with `additionalProperties: false` in `mcp/server.mjs`
 *        matching `plugin.json` `builderTools + qcAuditTools` (`>= 18`).
 *      - Multi-host manifests (`.claude-plugin/{plugin,marketplace}.json`,
 *        `.cursor-plugin/{plugin,marketplace}.json`, `.mcp.json`, `server.json`,
 *        `package.json`, `lessons/index.json`) when checking assembled standalone repo (`--design-craft-dir`).
 *      - Legal & community docs (`README.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `SECURITY.md`, `CHANGELOG.md`).
 *      - ZERO `/Users/` local paths and ZERO internal monorepo back-references.
 *
 * Usage:
 *   node scripts/verify-github-repo-packaging.mjs
 *   node scripts/verify-github-repo-packaging.mjs --design-craft-dir _iwish-output/adhoc-workspace/scratch/design-craft-dist
 *   node scripts/verify-github-repo-packaging.mjs --design-craft-only --design-craft-dir /tmp/design-craft-dist
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const MAX_SKILL_TOKENS = 100;
const MAX_SKILL_BYTES = 1024;
const MAX_LESSON_CHARS = 400;
const MAX_LESSON_TOKENS = 100;
const MAX_LESSON_BYTES = 1024;
const MIN_DYNAMIC_MCP_TOOLS = 18;
const VALID_CATEGORIES = new Set(["core", "domain", "craft"]);
const LOCAL_HOST_PATH_RE = /\/Users\/[A-Za-z0-9._-]+/;
const FORBIDDEN_DESIGN_CRAFT_BACKREFS = [
  /packages\/builtin-skills/,
  /@cowok-design\//,
  /\bcrates\//,
  /\bsrc\/features\//,
  /_iwish-output\//,
  /motion_compiler\.rs/,
  /fx_catalog_manifest\.rs/,
  /html_forge::/,
  /plugin_host::/,
  /spec_registry::/,
  /material-vault\.ts/,
  /\bProjectSyncReviewModal\b/,
];

export const REQUIRED_COWOK_ROOT_FILES = [
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "rust-toolchain.toml",
  ".nvmrc",
  ".gitignore",
  ".github/CODEOWNERS",
  ".github/workflows/ci.yml",
  ".github/workflows/release-packaging.yml",
];

export const REQUIRED_DESIGN_CRAFT_DOCS = [
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "SECURITY.md",
  "CHANGELOG.md",
];

export const REQUIRED_ASSEMBLED_MULTIHOST_MANIFESTS = [
  ".claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
  ".cursor-plugin/plugin.json",
  ".cursor-plugin/marketplace.json",
  ".mcp.json",
  "server.json",
  "plugin.json",
  "package.json",
  "lessons/index.json",
];

const REQUIRED_GITIGNORE_TOKENS = [
  "_iwish-output/",
  ".agent/",
  ".agents/",
  ".iwish/",
  ".worktrees/",
  "*.db",
  "*.db-wal",
  "*.db-shm",
  ".env",
  ".env.*",
];

const FORBIDDEN_TRACKED_PREFIXES = [
  "_iwish-output/",
  ".agent/",
  ".agents/",
  ".iwish/",
  ".worktrees/",
];

const ROUTING_V2_FRONTMATTER_KEYS = new Set([
  "primary_goal",
  "deliverable_kinds",
  "tags",
  "positive_triggers",
  "anti_triggers",
]);

export function stripRoutingV2FrontmatterKeys(fm) {
  const out = [];
  let skippingBlock = false;
  for (const line of fm.split(/\r?\n/)) {
    const isTopLevel = line.length > 0 && !/^\s/.test(line);
    if (isTopLevel) {
      skippingBlock = false;
      const m = line.match(/^([A-Za-z0-9_-]+)\s*:(.*)$/);
      if (m && ROUTING_V2_FRONTMATTER_KEYS.has(m[1])) {
        const afterColon = m[2].trim();
        // Only skip indented continuation lines when the key starts a block/list scalar
        skippingBlock = afterColon === "" || afterColon.startsWith("#") || /^[|>][0-9+-]*\s*(?:#.*)?$/.test(afterColon);
        continue;
      }
    } else if (skippingBlock && (/^\s+-/.test(line) || /^\s+[^#\s]/.test(line) || line.trim() === "")) {
      continue;
    } else if (skippingBlock) {
      skippingBlock = false;
    }
    out.push(line);
  }
  return out.join("\n").trim();
}

function estimateTokenCount(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const charEst = Math.ceil(trimmed.length / 4);
  const wordEst = Math.ceil(trimmed.split(/\s+/).length * 1.33);
  return Math.max(charEst, wordEst);
}

function extractFrontmatter(raw) {
  const clean = raw.replace(/^\uFEFF/, "");
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? match[1].trim() : null;
}

function collectFilesRecursive(rootDir, subDir = "") {
  const current = subDir ? path.join(rootDir, subDir) : rootDir;
  if (!fs.existsSync(current)) return [];
  const results = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const rel = subDir ? path.join(subDir, entry.name) : entry.name;
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(rootDir, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results.sort();
}

function isForbiddenTrackedGitPath(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  for (const prefix of FORBIDDEN_TRACKED_PREFIXES) {
    if (normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)) {
      return true;
    }
  }
  const base = path.posix.basename(normalized);
  if (/\.db(-wal|-shm|-journal)?$/i.test(base)) {
    return true;
  }
  if ((base === ".env" || base.startsWith(".env.")) && base !== ".env.example") {
    return true;
  }
  return false;
}

function listTrackedGitFiles(repoRoot) {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return out.split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

export function verifyCowokDesignPackaging(repoRoot, options = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const skipGitTracked = Boolean(options.skipGitTracked);
  const violations = [];

  for (const rel of REQUIRED_COWOK_ROOT_FILES) {
    const abs = path.join(resolvedRoot, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      violations.push({
        scope: "cowok-design",
        code: "MISSING_ROOT_FILE",
        path: rel,
        detail: `Required root GitHub packaging file missing: ${rel}`,
      });
      continue;
    }
    const content = fs.readFileSync(abs, "utf8");
    if (content.trim().length === 0) {
      violations.push({
        scope: "cowok-design",
        code: "EMPTY_ROOT_FILE",
        path: rel,
        detail: `Required root GitHub packaging file is empty: ${rel}`,
      });
    }
    if (LOCAL_HOST_PATH_RE.test(content)) {
      violations.push({
        scope: "cowok-design",
        code: "LOCAL_HOST_PATH_LEAK",
        path: rel,
        detail: `Local host path (/Users/...) leaked in public root file ${rel}`,
      });
    }
  }

  const agentsPath = path.join(resolvedRoot, "AGENTS.md");
  if (fs.existsSync(agentsPath)) {
    const agentsText = fs.readFileSync(agentsPath, "utf8");
    const constitutionParts = [agentsText];
    for (const rel of [
      ".iwish/references/project-agents-constitution.md",
      "specs/PROJECT_CONSTITUTION.md",
    ]) {
      const abs = path.join(resolvedRoot, ...rel.split("/"));
      if (agentsText.includes(rel) && fs.existsSync(abs)) {
        constitutionParts.push(fs.readFileSync(abs, "utf8"));
      }
    }
    const agentsConstitution = constitutionParts.join("\n");
    if (!agentsConstitution.includes(".cowok-design/specs/")) {
      violations.push({
        scope: "cowok-design",
        code: "AGENTS_MISSING_SSOT_LAWS",
        path: "AGENTS.md",
        detail: "Root AGENTS.md must define Constitutional Living Spec SSOT Laws for .cowok-design/specs/.",
      });
    }
    if (
      !agentsConstitution.includes(".agent/skills/") ||
      !agentsConstitution.includes("packages/design-craft/skills/")
    ) {
      violations.push({
        scope: "cowok-design",
        code: "AGENTS_MISSING_QUARANTINE_FENCE",
        path: "AGENTS.md",
        detail: "Root AGENTS.md must define Quarantine Fence isolating .agent/skills/* from packages/design-craft/skills/*.",
      });
    }
  }

  const gitignorePath = path.join(resolvedRoot, ".gitignore");
  if (fs.existsSync(gitignorePath)) {
    const lines = fs
      .readFileSync(gitignorePath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim());
    const lineSet = new Set(lines);
    for (const token of REQUIRED_GITIGNORE_TOKENS) {
      if (!lineSet.has(token)) {
        violations.push({
          scope: "cowok-design",
          code: "GITIGNORE_MISSING_RULE",
          path: ".gitignore",
          detail: `.gitignore missing required hygiene rule '${token}'`,
        });
      }
    }
    if (lineSet.has("AGENTS.md") || lineSet.has("/AGENTS.md")) {
      violations.push({
        scope: "cowok-design",
        code: "GITIGNORE_BLOCKS_ROOT_AGENTS",
        path: ".gitignore",
        detail: ".gitignore must NOT ignore root tracked AGENTS.md",
      });
    }
  }

  if (!skipGitTracked) {
    const tracked = listTrackedGitFiles(resolvedRoot);
    if (tracked === null) {
      violations.push({
        scope: "cowok-design",
        code: "GIT_LS_FILES_UNAVAILABLE",
        path: ".git",
        detail: "Unable to execute 'git ls-files' to audit tracked repository hygiene (fail-closed).",
      });
    } else {
      const forbiddenTracked = tracked.filter(isForbiddenTrackedGitPath);
      if (forbiddenTracked.length > 0) {
        const preview = forbiddenTracked.slice(0, 10).join(", ");
        violations.push({
          scope: "cowok-design",
          code: "FORBIDDEN_TRACKED_FILES",
          path: forbiddenTracked[0],
          count: forbiddenTracked.length,
          detail: `git ls-files found ${forbiddenTracked.length} forbidden tracked file(s): ${preview}`,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    repoRoot: resolvedRoot,
    violations,
  };
}

export function verifyDesignCraftPackaging(designCraftDir, options = {}) {
  const resolvedDir = path.resolve(designCraftDir);
  const requireMultiHostManifests = Boolean(options.requireMultiHostManifests);
  const violations = [];

  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    return {
      ok: false,
      designCraftDir: resolvedDir,
      skillCount: 0,
      lessonCount: 0,
      mcpSchemaCount: 0,
      violations: [
        {
          scope: "design-craft",
          code: "DESIGN_CRAFT_DIR_MISSING",
          path: resolvedDir,
          detail: `design-craft directory not found at '${resolvedDir}'`,
        },
      ],
    };
  }

  // 1. Required legal & community docs
  for (const doc of REQUIRED_DESIGN_CRAFT_DOCS) {
    const abs = path.join(resolvedDir, doc);
    if (!fs.existsSync(abs) || fs.readFileSync(abs, "utf8").trim().length === 0) {
      violations.push({
        scope: "design-craft",
        code: "MISSING_LEGAL_DOC",
        path: doc,
        detail: `Required design-craft documentation/legal file missing or empty: ${doc}`,
      });
    }
  }

  // 2. Multi-host manifests (mandatory for assembled clean-room repo)
  let pluginManifest = null;
  const manifestsToCheck = requireMultiHostManifests
    ? REQUIRED_ASSEMBLED_MULTIHOST_MANIFESTS
    : ["plugin.json"];
  for (const rel of manifestsToCheck) {
    const abs = path.join(resolvedDir, rel);
    if (!fs.existsSync(abs)) {
      violations.push({
        scope: "design-craft",
        code: "MISSING_MANIFEST",
        path: rel,
        detail: `Required design-craft manifest missing: ${rel}`,
      });
      continue;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
      if (rel === "plugin.json") {
        pluginManifest = parsed;
        if (!parsed.readinessSkillMap || typeof parsed.readinessSkillMap !== "object") {
          violations.push({
            scope: "design-craft",
            code: "PLUGIN_JSON_MISSING_READINESS_MAP",
            path: rel,
            detail: "plugin.json must define readinessSkillMap (L0..L3)",
          });
        }
        if (!parsed.legacyAliases || typeof parsed.legacyAliases !== "object") {
          violations.push({
            scope: "design-craft",
            code: "PLUGIN_JSON_MISSING_LEGACY_ALIASES",
            path: rel,
            detail: "plugin.json must define legacyAliases for 1-cycle backwards compatibility",
          });
        }
      }
      if (rel === ".mcp.json") {
        const raw = fs.readFileSync(abs, "utf8");
        if (LOCAL_HOST_PATH_RE.test(raw)) {
          violations.push({
            scope: "design-craft",
            code: "LOCAL_HOST_PATH_LEAK",
            path: rel,
            detail: ".mcp.json must use portable paths, not /Users/...",
          });
        }
      }
    } catch (err) {
      violations.push({
        scope: "design-craft",
        code: "INVALID_JSON_MANIFEST",
        path: rel,
        detail: `Invalid JSON in ${rel}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  // 3. Flat 1-level skills/<slug>/SKILL.md discovery & frontmatter budget
  const skillsDir = path.join(resolvedDir, "skills");
  let skillCount = 0;
  if (!fs.existsSync(skillsDir)) {
    violations.push({
      scope: "design-craft",
      code: "SKILLS_DIR_MISSING",
      path: "skills",
      detail: "skills/ directory missing in design-craft",
    });
  } else {
    for (const forbiddenNested of ["craft", "domain-business"]) {
      if (fs.existsSync(path.join(skillsDir, forbiddenNested))) {
        violations.push({
          scope: "design-craft",
          code: "NESTED_SKILLS_BUCKET_FORBIDDEN",
          path: `skills/${forbiddenNested}`,
          detail: `skills/${forbiddenNested} must be flattened to 1-level skills/<slug>/SKILL.md (GAP-DC-01)`,
        });
      }
    }
    const skillDirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const slug of skillDirs) {
      const skillFile = path.join(skillsDir, slug, "SKILL.md");
      if (!fs.existsSync(skillFile)) {
        violations.push({
          scope: "design-craft",
          code: "SKILL_MD_MISSING",
          path: `skills/${slug}/SKILL.md`,
          detail: `Directory skills/${slug} does not contain SKILL.md (must be 1-level flat)`,
        });
        continue;
      }
      skillCount++;
      const fm = extractFrontmatter(fs.readFileSync(skillFile, "utf8"));
      if (!fm) {
        violations.push({
          scope: "design-craft",
          code: "SKILL_FRONTMATTER_MISSING",
          path: `skills/${slug}/SKILL.md`,
          detail: `Missing YAML frontmatter in skills/${slug}/SKILL.md`,
        });
        continue;
      }
      const tokens = estimateTokenCount(stripRoutingV2FrontmatterKeys(fm));
      const bytes = Buffer.byteLength(fm, "utf8");
      if (tokens > MAX_SKILL_TOKENS || bytes > MAX_SKILL_BYTES) {
        violations.push({
          scope: "design-craft",
          code: "SKILL_FRONTMATTER_BUDGET_EXCEEDED",
          path: `skills/${slug}/SKILL.md`,
          detail: `skills/${slug}/SKILL.md frontmatter exceeds budget (${tokens} tokens / ${bytes} bytes; max ${MAX_SKILL_TOKENS} tok / ${MAX_SKILL_BYTES} bytes)`,
        });
      }
      const catMatch = fm.match(/^category:\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s#\r\n]+))\s*(?:#.*)?$/m);
      const parsedCategory = (catMatch?.[1] ?? catMatch?.[2] ?? catMatch?.[3] ?? "").trim();
      if (!catMatch || !VALID_CATEGORIES.has(parsedCategory)) {
        violations.push({
          scope: "design-craft",
          code: "SKILL_CATEGORY_INVALID",
          path: `skills/${slug}/SKILL.md`,
          detail: `skills/${slug}/SKILL.md must declare scalar category: core | domain | craft`,
        });
      }
    }
  }

  // 4. Lessons frontmatter budget (<= 400 chars, <= 100 tokens, <= 1024 bytes)
  const lessonsDir = path.join(resolvedDir, "lessons");
  let lessonCount = 0;
  if (fs.existsSync(lessonsDir)) {
    const lessonFiles = fs
      .readdirSync(lessonsDir)
      .filter((f) => f.endsWith(".md"))
      .sort();
    for (const file of lessonFiles) {
      lessonCount++;
      const rel = `lessons/${file}`;
      const fm = extractFrontmatter(fs.readFileSync(path.join(lessonsDir, file), "utf8"));
      if (!fm) {
        violations.push({
          scope: "design-craft",
          code: "LESSON_FRONTMATTER_MISSING",
          path: rel,
          detail: `Missing YAML frontmatter in ${rel}`,
        });
        continue;
      }
      const chars = fm.length;
      const tokens = estimateTokenCount(fm);
      const bytes = Buffer.byteLength(fm, "utf8");
      if (chars > MAX_LESSON_CHARS || tokens > MAX_LESSON_TOKENS || bytes > MAX_LESSON_BYTES) {
        violations.push({
          scope: "design-craft",
          code: "LESSON_FRONTMATTER_BUDGET_EXCEEDED",
          path: rel,
          detail: `${rel} frontmatter exceeds budget (${chars} chars / ${tokens} tokens / ${bytes} bytes; max ${MAX_LESSON_CHARS} chars / ${MAX_LESSON_TOKENS} tok / ${MAX_LESSON_BYTES} bytes)`,
        });
      }
    }
  }

  // 5. MCP server.mjs explicit TOOL_INPUT_SCHEMAS with additionalProperties: false (computed from plugin.json)
  const builderTools = Array.isArray(pluginManifest?.capabilities?.builderTools)
    ? pluginManifest.capabilities.builderTools
    : [];
  const qcAuditTools = Array.isArray(pluginManifest?.capabilities?.qcAuditTools)
    ? pluginManifest.capabilities.qcAuditTools
    : [];
  const declaredMcpTools = [...builderTools, ...qcAuditTools];
  const expectedMcpToolCount = Math.max(MIN_DYNAMIC_MCP_TOOLS, declaredMcpTools.length);

  const mcpServerPath = path.join(resolvedDir, "mcp", "server.mjs");
  let mcpSchemaCount = 0;
  if (!fs.existsSync(mcpServerPath)) {
    violations.push({
      scope: "design-craft",
      code: "MCP_SERVER_MISSING",
      path: "mcp/server.mjs",
      detail: "mcp/server.mjs missing in design-craft",
    });
  } else {
    const mcpSource = fs.readFileSync(mcpServerPath, "utf8");
    const schemaBlockMatch = mcpSource.match(
      /const\s+TOOL_INPUT_SCHEMAS\s*=\s*(?:Object\.freeze\s*\(\s*)?\{([\s\S]*?)\n\}\s*\)?\s*;/
    );
    if (!schemaBlockMatch) {
      violations.push({
        scope: "design-craft",
        code: "MCP_TOOL_SCHEMAS_MISSING",
        path: "mcp/server.mjs",
        detail: `mcp/server.mjs must define TOOL_INPUT_SCHEMAS for >= ${expectedMcpToolCount} MCP tools`,
      });
    } else {
      const schemaBlock = schemaBlockMatch[1];
      const falseMatches = schemaBlock.match(/additionalProperties\s*:\s*false/g) ?? [];
      const trueMatches = schemaBlock.match(/additionalProperties\s*:\s*true/g) ?? [];
      mcpSchemaCount = falseMatches.length;
      if (mcpSchemaCount < expectedMcpToolCount) {
        violations.push({
          scope: "design-craft",
          code: "MCP_TOOL_SCHEMAS_INCOMPLETE",
          path: "mcp/server.mjs",
          detail: `Expected >= ${expectedMcpToolCount} explicit schemas with additionalProperties: false, found ${mcpSchemaCount}`,
        });
      }
      for (const toolName of declaredMcpTools) {
        const escaped = toolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const keyRe = new RegExp(`["']?${escaped}["']?\\s*:\\s*\\{`);
        if (!keyRe.test(schemaBlock)) {
          violations.push({
            scope: "design-craft",
            code: "MCP_TOOL_SCHEMA_MISSING_DECLARED",
            path: "mcp/server.mjs",
            detail: `TOOL_INPUT_SCHEMAS missing declared plugin.json tool '${toolName}'`,
          });
        }
      }
      if (trueMatches.length > 0) {
        violations.push({
          scope: "design-craft",
          code: "MCP_TOOL_SCHEMAS_PERMISSIVE",
          path: "mcp/server.mjs",
          detail: "TOOL_INPUT_SCHEMAS must not contain additionalProperties: true",
        });
      }
    }
    if (/additionalProperties\s*:\s*true/.test(mcpSource)) {
      violations.push({
        scope: "design-craft",
        code: "MCP_FALLBACK_PERMISSIVE_SCHEMA",
        path: "mcp/server.mjs",
        detail: "mcp/server.mjs still contains permissive { additionalProperties: true } fallback",
      });
    }
  }

  // 6. Zero /Users/... local host paths and zero internal monorepo back-refs across all files
  const allFiles = collectFilesRecursive(resolvedDir);
  for (const rel of allFiles) {
    const abs = path.join(resolvedDir, rel);
    const ext = path.extname(rel).toLowerCase();
    if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff2", ".ttf"].includes(ext)) {
      continue;
    }
    const text = fs.readFileSync(abs, "utf8");
    if (LOCAL_HOST_PATH_RE.test(text)) {
      violations.push({
        scope: "design-craft",
        code: "LOCAL_HOST_PATH_LEAK",
        path: rel,
        detail: `Local host path (/Users/...) leaked in design-craft file ${rel}`,
      });
    }
    for (const pattern of FORBIDDEN_DESIGN_CRAFT_BACKREFS) {
      if (pattern.test(text)) {
        violations.push({
          scope: "design-craft",
          code: "INTERNAL_BACKREF_LEAK",
          path: rel,
          detail: `Internal monorepo back-reference ${pattern} leaked in ${rel}`,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    designCraftDir: resolvedDir,
    skillCount,
    lessonCount,
    mcpSchemaCount,
    violations,
  };
}

export function verifyDualRepoPackaging(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const designCraftOnly = Boolean(options.designCraftOnly);
  const designCraftDir = options.designCraftDir
    ? path.resolve(options.designCraftDir)
    : null;

  const violations = [];
  let cowokReport = null;
  if (!designCraftOnly) {
    cowokReport = verifyCowokDesignPackaging(repoRoot, {
      skipGitTracked: Boolean(options.skipGitTracked),
    });
    violations.push(...cowokReport.violations);
  }

  const inRepoDesignCraft = path.join(repoRoot, "packages", "design-craft");
  let inRepoDesignCraftReport = null;
  if (!designCraftOnly && fs.existsSync(inRepoDesignCraft)) {
    inRepoDesignCraftReport = verifyDesignCraftPackaging(inRepoDesignCraft, {
      requireMultiHostManifests: false,
    });
    violations.push(...inRepoDesignCraftReport.violations);
  }

  let assembledDesignCraftReport = null;
  const defaultAssembledDir = path.join(
    repoRoot,
    "_iwish-output",
    "adhoc-workspace",
    "scratch",
    "design-craft-dist"
  );
  const targetAssembled = designCraftDir ?? (fs.existsSync(defaultAssembledDir) ? defaultAssembledDir : null);
  if (targetAssembled) {
    assembledDesignCraftReport = verifyDesignCraftPackaging(targetAssembled, {
      requireMultiHostManifests: true,
    });
    violations.push(...assembledDesignCraftReport.violations);
  } else if (designCraftOnly) {
    violations.push({
      scope: "design-craft",
      code: "DESIGN_CRAFT_DIR_REQUIRED",
      path: "",
      detail: "--design-craft-only requires --design-craft-dir <dir>",
    });
  }

  return {
    ok: violations.length === 0,
    cowokReport,
    inRepoDesignCraftReport,
    assembledDesignCraftReport,
    violations,
  };
}

function parseCliArgs(argv) {
  const opts = {
    repoRoot: DEFAULT_REPO_ROOT,
    designCraftDir: undefined,
    designCraftOnly: false,
    skipGitTracked: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--repo-root" && argv[i + 1]) {
      opts.repoRoot = argv[++i];
    } else if (arg === "--design-craft-dir" && argv[i + 1]) {
      opts.designCraftDir = argv[++i];
    } else if (arg === "--design-craft-only") {
      opts.designCraftOnly = true;
    } else if (arg === "--skip-git-tracked") {
      opts.skipGitTracked = true;
    } else if (arg === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = verifyDualRepoPackaging(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    console.log("[verify-github-repo-packaging] PASS — Dual-repo packaging gates satisfied (0 leaks, 100% manifests & legal docs).");
  } else {
    console.error(`[verify-github-repo-packaging] FAIL — ${report.violations.length} packaging violation(s):`);
    for (const v of report.violations) {
      console.error(`  - [${v.scope}:${v.code}] ${v.path ? `${v.path}: ` : ""}${v.detail}`);
    }
  }
  if (!report.ok) {
    process.exit(1);
  }
}

function isMainEntry() {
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
