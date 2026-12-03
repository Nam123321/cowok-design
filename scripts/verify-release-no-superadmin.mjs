#!/usr/bin/env node
/**
 * Story 17.1 (AC-04, RISK_OPEN-03): Release Zero-Leak Verifier for SuperAdmin Plane 2
 *
 * Fail-closed CI & release gate ensuring:
 *   1. Frontend production bundle (`dist/`) contains ZERO SuperAdmin UI symbols or
 *      admin/control-plane API route strings across all 4 admin route families.
 *   2. Release Rust binaries (`target/release/harness-daemon`, `target/release/cowok-design`)
 *      compiled with default features (`cloud-control-plane` OFF) contain ZERO raw byte
 *      occurrences of the 4 admin route families.
 *
 * Usage:
 *   node scripts/verify-release-no-superadmin.mjs
 *   node scripts/verify-release-no-superadmin.mjs --dist dist --check-binary
 *   node scripts/verify-release-no-superadmin.mjs --binary target/release/harness-daemon --skip-dist
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const DIST_SCAN_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".html", ".css"]);

/**
 * 4 admin route/symbol families forbidden in public client releases:
 *   Family 1: SuperAdmin portal symbols & `/api/v1/superadmin/`
 *   Family 2: `/api/v1/admin/`
 *   Family 3: `/v1/admin/`
 *   Family 4: 7 gated `/api/v1/distribution-ops/*` admin mutation/listing routes
 *             (client read-only `*-manifest` endpoints are NOT matched).
 */
export const FORBIDDEN_DIST_RULES = [
  { id: "SYMBOL_SUPERADMIN_PORTAL_PAGE", family: "superadmin-ui", pattern: /\bSuperAdminPortalPage\b/ },
  { id: "SYMBOL_PORTALS_SUPERADMIN", family: "superadmin-ui", pattern: /portals\/superadmin/ },
  { id: "ROUTE_API_V1_SUPERADMIN", family: "api-v1-superadmin", pattern: /\/api\/v1\/superadmin\// },
  { id: "ROUTE_API_V1_ADMIN", family: "api-v1-admin", pattern: /\/api\/v1\/admin\// },
  { id: "ROUTE_V1_ADMIN", family: "v1-admin", pattern: /\/v1\/admin\// },
  {
    id: "ROUTE_DIST_OPS_RELEASES_ROLLOUT",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/releases\/rollout\b/,
  },
  {
    id: "ROUTE_DIST_OPS_SKILLS_CATALOG_BULK",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/skills\/catalog\/bulk\b/,
  },
  {
    id: "ROUTE_DIST_OPS_SKILLS_CATALOG",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/skills\/catalog(?![-_]manifest\b)(?:["'`?\s/]|$)/,
  },
  {
    id: "ROUTE_DIST_OPS_EXPERIMENTS",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/experiments(?![-_]manifest\b)(?:["'`?\s/]|$)/,
  },
  {
    id: "ROUTE_DIST_OPS_SKILLS_QUARANTINE",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/skills\/quarantine\b/,
  },
  {
    id: "ROUTE_DIST_OPS_LICENSES",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/licenses\b/,
  },
  {
    id: "ROUTE_DIST_OPS_AUDIT_LOGS",
    family: "distribution-ops-admin",
    pattern: /\/api\/v1\/distribution-ops\/audit-logs\b/,
  },
];

export const FORBIDDEN_BINARY_LITERALS = [
  { id: "BIN_API_V1_ADMIN", family: "api-v1-admin", literal: "/api/v1/admin/" },
  { id: "BIN_V1_ADMIN", family: "v1-admin", literal: "/v1/admin/" },
  { id: "BIN_API_V1_SUPERADMIN", family: "api-v1-superadmin", literal: "/api/v1/superadmin/" },
  {
    id: "BIN_DIST_OPS_RELEASES_ROLLOUT",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/releases/rollout",
  },
  {
    id: "BIN_DIST_OPS_SKILLS_CATALOG_BULK",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/skills/catalog/bulk",
  },
  {
    id: "BIN_DIST_OPS_SKILLS_CATALOG",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/skills/catalog",
    disallowedNextPrefix: "-manifest",
  },
  {
    id: "BIN_DIST_OPS_EXPERIMENTS",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/experiments",
    disallowedNextPrefix: "-manifest",
  },
  {
    id: "BIN_DIST_OPS_SKILLS_QUARANTINE",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/skills/quarantine",
  },
  {
    id: "BIN_DIST_OPS_LICENSES",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/licenses",
  },
  {
    id: "BIN_DIST_OPS_AUDIT_LOGS",
    family: "distribution-ops-admin",
    literal: "/api/v1/distribution-ops/audit-logs",
  },
];

function collectDistFiles(rootDir, subDir = "") {
  const current = subDir ? path.join(rootDir, subDir) : rootDir;
  const out = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const rel = subDir ? path.join(subDir, entry.name) : entry.name;
    if (entry.isDirectory()) {
      out.push(...collectDistFiles(rootDir, rel));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (DIST_SCAN_EXTENSIONS.has(ext)) {
        out.push(rel);
      }
    }
  }
  return out.sort();
}

export function scanDistDirectory(distDir) {
  const resolved = path.resolve(distDir);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return {
      ok: false,
      scannedFiles: 0,
      violations: [
        {
          target: resolved,
          ruleId: "DIST_MISSING",
          family: "dist-integrity",
          detail: `dist directory does not exist at '${resolved}' (fail-closed)`,
        },
      ],
    };
  }

  const files = collectDistFiles(resolved);
  if (files.length === 0) {
    return {
      ok: false,
      scannedFiles: 0,
      violations: [
        {
          target: resolved,
          ruleId: "DIST_EMPTY",
          family: "dist-integrity",
          detail: `No build artifacts (.js/.mjs/.html/.css) found under '${resolved}' (fail-closed)`,
        },
      ],
    };
  }

  const violations = [];
  for (const rel of files) {
    const abs = path.join(resolved, rel);
    const content = fs.readFileSync(abs, "utf8");
    for (const rule of FORBIDDEN_DIST_RULES) {
      const match = rule.pattern.exec(content);
      if (match) {
        violations.push({
          target: rel,
          ruleId: rule.id,
          family: rule.family,
          matched: match[0],
          detail: `Forbidden SuperAdmin token/route '${match[0]}' leaked in ${rel}`,
        });
      }
    }
  }

  return {
    ok: violations.length === 0,
    scannedFiles: files.length,
    violations,
  };
}

function bufferHasForbiddenLiteral(buf, rule) {
  const needle = Buffer.from(rule.literal, "utf8");
  const excludeBuf = rule.disallowedNextPrefix
    ? Buffer.from(rule.disallowedNextPrefix, "utf8")
    : null;
  let offset = 0;
  while (offset <= buf.length - needle.length) {
    const idx = buf.indexOf(needle, offset);
    if (idx < 0) return -1;
    if (excludeBuf) {
      const afterStart = idx + needle.length;
      const afterSlice = buf.subarray(afterStart, afterStart + excludeBuf.length);
      if (afterSlice.equals(excludeBuf)) {
        offset = idx + 1;
        continue;
      }
    }
    return idx;
  }
  return -1;
}

export function scanBinaryFile(binaryPath) {
  const resolved = path.resolve(binaryPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return {
      ok: false,
      binaryPath: resolved,
      byteLength: 0,
      violations: [
        {
          target: resolved,
          ruleId: "BINARY_MISSING",
          family: "binary-integrity",
          detail: `Release binary not found at '${resolved}'`,
        },
      ],
    };
  }

  const rawBuffer = fs.readFileSync(resolved);
  const violations = [];
  for (const rule of FORBIDDEN_BINARY_LITERALS) {
    const offset = bufferHasForbiddenLiteral(rawBuffer, rule);
    if (offset >= 0) {
      violations.push({
        target: path.basename(resolved),
        ruleId: rule.id,
        family: rule.family,
        matched: rule.literal,
        byteOffset: offset,
        detail: `Forbidden admin route '${rule.literal}' found in release binary ${path.basename(resolved)} at byte offset ${offset}`,
      });
    }
  }

  return {
    ok: violations.length === 0,
    binaryPath: resolved,
    byteLength: rawBuffer.length,
    violations,
  };
}

export function verifyReleaseNoSuperAdmin(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const skipDist = Boolean(options.skipDist);
  const requireBinary = Boolean(options.checkBinary);
  const distDir = path.resolve(options.distDir ?? path.join(repoRoot, "dist"));

  const defaultCandidates = [
    path.join(repoRoot, "target", "release", "harness-daemon"),
    path.join(repoRoot, "target", "release", "harness-daemon.exe"),
    path.join(repoRoot, "target", "release", "cowok-design"),
    path.join(repoRoot, "target", "release", "cowok-design.exe"),
  ];

  const explicitBinaries = Array.isArray(options.binaries) && options.binaries.length > 0
    ? options.binaries.map((p) => path.resolve(p))
    : null;

  const binariesToScan = explicitBinaries
    ? explicitBinaries
    : defaultCandidates.filter((p) => fs.existsSync(p));

  const violations = [];
  let distReport = null;
  if (!skipDist) {
    distReport = scanDistDirectory(distDir);
    violations.push(...distReport.violations);
  }

  const binaryReports = [];
  if (requireBinary && binariesToScan.length === 0) {
    violations.push({
      target: path.join(repoRoot, "target", "release"),
      ruleId: "BINARY_REQUIRED_MISSING",
      family: "binary-integrity",
      detail:
        "Flag --check-binary was set, but neither target/release/harness-daemon nor target/release/cowok-design exists.",
    });
  } else {
    for (const binPath of binariesToScan) {
      const binReport = scanBinaryFile(binPath);
      binaryReports.push(binReport);
      violations.push(...binReport.violations);
    }
  }

  return {
    ok: violations.length === 0,
    distReport,
    binaryReports,
    violations,
  };
}

function parseCliArgs(argv) {
  const opts = {
    distDir: undefined,
    binaries: [],
    checkBinary: false,
    skipDist: false,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dist" && argv[i + 1]) {
      opts.distDir = argv[++i];
    } else if (arg === "--binary" && argv[i + 1]) {
      opts.binaries.push(argv[++i]);
    } else if (arg === "--check-binary") {
      opts.checkBinary = true;
    } else if (arg === "--skip-dist") {
      opts.skipDist = true;
    } else if (arg === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = verifyReleaseNoSuperAdmin(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    const distCount = report.distReport ? report.distReport.scannedFiles : 0;
    const binCount = report.binaryReports.length;
    console.log(
      `[verify-release-no-superadmin] PASS — 0 SuperAdmin leaks detected (dist files scanned: ${distCount}, binaries scanned: ${binCount}).`
    );
  } else {
    console.error(
      `[verify-release-no-superadmin] FAIL — ${report.violations.length} SuperAdmin leak violation(s) detected:`
    );
    for (const v of report.violations) {
      console.error(`  - [${v.ruleId}] (${v.family}) ${v.detail}`);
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
