#!/usr/bin/env node
/**
 * Stamp real release SHA-256 checksums into generated copies of
 * `packaging/npm/package.json` and `packaging/homebrew/cowok-design.rb`
 * during GitHub Release finalization (never mutating git-tracked placeholders).
 *
 * Usage:
 *   node scripts/release-stamp-checksums.mjs \
 *     --checksums-dir <dir> \
 *     --npm-out <path> \
 *     --homebrew-out <path> \
 *     [--version <semver>]
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

export const EMPTY_FILE_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function isValidSha256(hex) {
  if (typeof hex !== "string") return false;
  const norm = hex.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(norm) && norm !== EMPTY_FILE_SHA256;
}

export function parseChecksumsDir(checksumsDir) {
  const absDir = path.resolve(checksumsDir);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Checksums directory not found: ${absDir}`);
  }
  const map = new Map();
  const stack = [absDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile() || !/^SHA256SUMS.*\.txt$/i.test(entry.name)) {
        continue;
      }
      const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const m = line.match(/^([0-9a-fA-F]{64})\s+[* ]?(.+)$/);
        if (!m) continue;
        const digest = m[1].toLowerCase();
        const assetName = path.basename(m[2].trim());
        if (!isValidSha256(digest)) {
          throw new Error(`Invalid or empty-file SHA-256 for '${assetName}': ${digest}`);
        }
        map.set(assetName, digest);
      }
    }
  }
  if (map.size === 0) {
    throw new Error(`No valid SHA256SUMS entries found under ${absDir}`);
  }
  return map;
}

export function stampReleaseManifests({
  checksumsDir,
  npmTemplatePath = path.join(REPO_ROOT, "packaging/npm/package.json"),
  homebrewTemplatePath = path.join(REPO_ROOT, "packaging/homebrew/cowok-design.rb"),
  npmOutPath,
  homebrewOutPath,
  version,
}) {
  const checksumMap = parseChecksumsDir(checksumsDir);
  const npmPkg = JSON.parse(fs.readFileSync(npmTemplatePath, "utf8"));
  const resolvedVersion = version || npmPkg.version;
  npmPkg.version = resolvedVersion;

  const missingNpmAssets = [];
  for (const [key, entry] of Object.entries(npmPkg.cowokChecksums ?? {})) {
    const ext = String(entry.triple || "").includes("windows") ? ".exe" : "";
    const assetName = `cowok-design-v${resolvedVersion}-${entry.triple}${ext}`;
    entry.asset = assetName;
    const sha = checksumMap.get(assetName);
    if (!sha) {
      missingNpmAssets.push(`${key} (${assetName})`);
      continue;
    }
    entry.sha256 = sha;
  }
  if (missingNpmAssets.length > 0) {
    throw new Error(`Missing SHA-256 entries for npm targets: ${missingNpmAssets.join(", ")}`);
  }

  let rb = fs.readFileSync(homebrewTemplatePath, "utf8").replace(
    /^(\s*version\s+)"([^"]+)"/m,
    `$1"${resolvedVersion}"`,
  );

  const brewTargets = [
    ["aarch64-apple-darwin", "REPLACE_WITH_RELEASE_SHA256_AARCH64_APPLE_DARWIN"],
    ["x86_64-apple-darwin", "REPLACE_WITH_RELEASE_SHA256_X86_64_APPLE_DARWIN"],
    ["aarch64-unknown-linux-gnu", "REPLACE_WITH_RELEASE_SHA256_AARCH64_UNKNOWN_LINUX_GNU"],
    ["x86_64-unknown-linux-gnu", "REPLACE_WITH_RELEASE_SHA256_X86_64_UNKNOWN_LINUX_GNU"],
  ];
  const missingBrewAssets = [];
  for (const [triple, placeholder] of brewTargets) {
    const archiveName = `cowok-design-v${resolvedVersion}-${triple}.tar.gz`;
    const sha = checksumMap.get(archiveName);
    if (!sha) {
      missingBrewAssets.push(`${triple} (${archiveName})`);
      continue;
    }
    rb = rb.replace(placeholder, sha);
  }
  if (missingBrewAssets.length > 0) {
    throw new Error(`Missing SHA-256 entries for Homebrew targets: ${missingBrewAssets.join(", ")}`);
  }

  const npmSerialized = `${JSON.stringify(npmPkg, null, 2)}\n`;
  if (npmSerialized.includes("REPLACE_WITH_RELEASE_SHA256_") || rb.includes("REPLACE_WITH_RELEASE_SHA256_")) {
    throw new Error("Placeholder SHA-256 token remained after stamping");
  }

  fs.mkdirSync(path.dirname(npmOutPath), { recursive: true });
  fs.writeFileSync(npmOutPath, npmSerialized, "utf8");
  fs.mkdirSync(path.dirname(homebrewOutPath), { recursive: true });
  fs.writeFileSync(homebrewOutPath, rb, "utf8");

  return {
    ok: true,
    version: resolvedVersion,
    npmOutPath,
    homebrewOutPath,
    stampedNpmTargets: Object.keys(npmPkg.cowokChecksums ?? {}),
    stampedHomebrewTargets: brewTargets.map(([t]) => t),
  };
}

function getArg(args, flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : "";
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return (
      pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href ===
      pathToFileURL(fs.realpathSync(__filename)).href
    );
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const args = process.argv.slice(2);
  const checksumsDir = getArg(args, "--checksums-dir");
  const npmOutPath = getArg(args, "--npm-out");
  const homebrewOutPath = getArg(args, "--homebrew-out");
  const version = getArg(args, "--version") || undefined;
  if (!checksumsDir || !npmOutPath || !homebrewOutPath) {
    console.error(
      "Usage: release-stamp-checksums.mjs --checksums-dir <dir> --npm-out <path> --homebrew-out <path> [--version <semver>]",
    );
    process.exit(2);
  }
  const result = stampReleaseManifests({
    checksumsDir,
    npmOutPath,
    homebrewOutPath,
    version,
  });
  console.log(JSON.stringify(result, null, 2));
}
