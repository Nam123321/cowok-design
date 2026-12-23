#!/usr/bin/env node
/**
 * Shift-Left Harness Hygiene & Anti-Rule-Rot Gate
 *
 * Enforces 3 mechanical invariants with remediation-injecting error messages:
 *   1. `.agents/AGENTS.md` line budget (<= 110) and live enforcer/proof paths (zero rule-rot).
 *   2. Zero internal Story/Epic identifiers inside `src/**` unit test filenames (`R-META-LEAK-05`).
 *   3. Presence & line budget (<= 60) of path-scoped `AGENTS.md` files (`crates/spec-registry`, `src/pages/settings`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const ROOT_AGENTS_PATH = '.agents/AGENTS.md';
const ROOT_AGENTS_FALLBACK_PATH = 'AGENTS.md';
const MAX_ROOT_AGENTS_LINES = 110;
const MAX_SCOPED_AGENTS_LINES = 60;
const SCOPED_AGENTS_FILES = [
  'crates/spec-registry/AGENTS.md',
  'src/pages/settings/AGENTS.md',
];
// Pre-existing legacy test filenames allowed until renamed; no NEW Story/Epic test filenames permitted in src/.
const LEGACY_STORY_TEST_ALLOWLIST = new Set([
  'src/features/flow/tests/story-05-5-flow-synthesize.test.tsx',
  'src/features/flow/tests/story-06-5-deck-generation.test.tsx',
]);
const PROOF_PATH_RE = /(?:src|tests|scripts|packages|crates|\.agent|\.opencodereview)\/[^\s`'"]+/g;
const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx)$/;
const STORY_LEAK_RE = /\b(story|epic)[-_]?\d+/i;
const RULE_TABLE_RE =
  /<!-- BEGIN ENFORCED MISTAKE-CLASS RULE TABLE -->([\s\S]*?)<!-- END ENFORCED MISTAKE-CLASS RULE TABLE -->/;

function checkRootAgentsTable(violations) {
  const relPath = [ROOT_AGENTS_PATH, ROOT_AGENTS_FALLBACK_PATH].find((rel) =>
    fs.existsSync(path.join(REPO_ROOT, rel))
  );
  if (!relPath) {
    violations.push(
      `[RULE-ROT] Missing ${ROOT_AGENTS_PATH} (and fallback ${ROOT_AGENTS_FALLBACK_PATH}).`
    );
    return;
  }
  const fullPath = path.join(REPO_ROOT, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);
  if (lines.length > MAX_ROOT_AGENTS_LINES) {
    violations.push(
      `[AGENTS-BLOAT] ${relPath} has ${lines.length} lines (max ${MAX_ROOT_AGENTS_LINES}). ` +
        'Move domain rules into path-scoped AGENTS.md files or mechanical tests/linters.'
    );
  }
  const match = content.match(RULE_TABLE_RE);
  if (!match) return;
  const rows = match[1].split(/\r?\n/).filter((line) => line.startsWith('| `'));
  for (const row of rows) {
    validateRuleRow(row, violations);
  }
}

function validateRuleRow(row, violations) {
  const cols = row.replace(/^\||\|$/g, '').split('|').map((col) => col.trim());
  if (cols.length < 4) return;
  const ruleId = cols[0].replace(/`/g, '');
  const enforcerMatch = cols[2].match(/`([^`]+)`/);
  const enforcerPath = enforcerMatch ? enforcerMatch[1] : '';
  if (!enforcerPath || !fs.existsSync(path.join(REPO_ROOT, enforcerPath))) {
    violations.push(
      `[RULE-ROT] Row \`${ruleId}\` references missing enforcer '${enforcerPath}'. ` +
        `Fix path or prune row from ${ROOT_AGENTS_PATH}.`
    );
  }
  const proofPaths = cols[3].match(PROOF_PATH_RE) || [];
  for (const proofPath of proofPaths) {
    if (!fs.existsSync(path.join(REPO_ROOT, proofPath))) {
      violations.push(
        `[RULE-ROT] Row \`${ruleId}\` references missing proof path '${proofPath}'. ` +
          `Update proof command or prune stale row from ${ROOT_AGENTS_PATH}.`
      );
    }
  }
}

function walkSrcTestLeaks(dir, violations) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrcTestLeaks(full, violations);
    } else if (TEST_FILE_RE.test(entry.name) && STORY_LEAK_RE.test(entry.name)) {
      const rel = path.relative(REPO_ROOT, full).replace(/\\/g, '/');
      if (LEGACY_STORY_TEST_ALLOWLIST.has(rel)) continue;
      violations.push(
        `[R-META-LEAK-05] Test file '${rel}' leaks an internal Story/Epic identifier in its filename. ` +
          'HOW TO FIX: Rename to a domain-descriptive filename and keep `// @story X.Y` in the file header comment.'
      );
    }
  }
}

function checkScopedAgentsFiles(violations) {
  for (const rel of SCOPED_AGENTS_FILES) {
    const full = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(full)) {
      violations.push(`[SCOPED-AGENTS] Missing path-scoped rule file '${rel}'.`);
      continue;
    }
    const lineCount = fs.readFileSync(full, 'utf8').split(/\r?\n/).length;
    if (lineCount > MAX_SCOPED_AGENTS_LINES) {
      violations.push(
        `[SCOPED-AGENTS-BLOAT] '${rel}' has ${lineCount} lines (max ${MAX_SCOPED_AGENTS_LINES}). Keep scoped rules concise.`
      );
    }
  }
}

function checkLegacyAllowlistFreshness(violations) {
  for (const rel of LEGACY_STORY_TEST_ALLOWLIST) {
    if (!fs.existsSync(path.join(REPO_ROOT, rel))) {
      violations.push(
        `[STALE-RATCHET] Remove '${rel}' from LEGACY_STORY_TEST_ALLOWLIST in scripts/verify-harness-hygiene.mjs.`
      );
    }
  }
}

const NON_RUNTIME_CATALOG_FILES = new Set([]);

function resolvePackPathJailed(packDir, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim() || path.isAbsolute(relPath)) return null;
  const root = path.resolve(packDir);
  const full = path.resolve(root, relPath);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

function checkSetParity(label, setA, setB, violations) {
  const missingInB = [...setA].filter((x) => !setB.has(x));
  const extraInB = [...setB].filter((x) => !setA.has(x));
  if (missingInB.length > 0 || extraInB.length > 0) {
    violations.push(
      `[META-DRIFT] ${label} set mismatch (missing=${missingInB.slice(0, 5).join(',')}, extra=${extraInB.slice(0, 5).join(',')}).`
    );
  }
}

function checkDesignCraftMetadataParity(violations) {
  const dcRoot = path.join(REPO_ROOT, 'packages', 'design-craft');
  if (!fs.existsSync(dcRoot)) return;

  // 1. Lessons parity (set identity between index.json <-> *.md, no stale "23 Craft Lessons")
  const lessonsDir = path.join(dcRoot, 'lessons');
  const lessonsIdxPath = path.join(lessonsDir, 'index.json');
  if (fs.existsSync(lessonsIdxPath)) {
    const lessonsIdx = JSON.parse(fs.readFileSync(lessonsIdxPath, 'utf8'));
    const diskLessons = new Set(fs.readdirSync(lessonsDir).filter((f) => f.endsWith('.md')));
    const idxLessons = new Set((lessonsIdx.lessons ?? []).map((l) => String(l.file || '')));
    if (lessonsIdx.count !== diskLessons.size) {
      violations.push(
        `[META-DRIFT] lessons/index.json count (${lessonsIdx.count}) does not match disk (${diskLessons.size} .md files).`
      );
    }
    checkSetParity('lessons', diskLessons, idxLessons, violations);
    const instrPath = path.join(dcRoot, 'mcp', 'instructions.md');
    if (fs.existsSync(instrPath)) {
      const instrTxt = fs.readFileSync(instrPath, 'utf8');
      if (/\b23\s+Craft\s+Lessons\b/i.test(instrTxt)) {
        violations.push('[META-DRIFT] packages/design-craft/mcp/instructions.md contains stale "23 Craft Lessons".');
      }
    }
  }

  // 2. Design systems parity (set identity across index.json, md/*.md, slices.typography, slices.palettes)
  const dsDir = path.join(dcRoot, 'catalogs', 'design-systems');
  const dsIdxPath = path.join(dsDir, 'index.json');
  if (fs.existsSync(dsIdxPath)) {
    const dsIdx = JSON.parse(fs.readFileSync(dsIdxPath, 'utf8'));
    const idxSlugs = new Set((dsIdx.items ?? []).map((x) => x.slug));
    const mdSlugs = new Set(fs.readdirSync(path.join(dsDir, 'md')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)));
    const slices = JSON.parse(fs.readFileSync(path.join(dsDir, 'slices.json'), 'utf8'));
    const typoSlugs = new Set((slices.typography ?? []).map((x) => x.slug));
    const palSlugs = new Set((slices.palettes ?? []).map((x) => x.slug));
    if (dsIdx.count !== dsIdx.items.length) {
      violations.push(`[META-DRIFT] design-systems index count=${dsIdx.count} != items.length=${dsIdx.items.length}.`);
    }
    checkSetParity('design-systems md', idxSlugs, mdSlugs, violations);
    checkSetParity('design-systems slices.typography', idxSlugs, typoSlugs, violations);
    checkSetParity('design-systems slices.palettes', idxSlugs, palSlugs, violations);
    for (const rel of ['mcp/server.mjs', 'skills/direct-brand-style/SKILL.md']) {
      const txt = fs.readFileSync(path.join(dcRoot, rel), 'utf8');
      if (/\b134\b.{0,25}(?:design[- ]system|bundled\s+brand)/i.test(txt)) {
        violations.push(`[META-DRIFT] packages/design-craft/${rel} still hardcodes stale "134" design-system count.`);
      }
    }
  }

  // 3. Runtime catalogs/*.json must be registered in builder-tools.mjs CATALOG_FILE_ALLOWLIST
  const btTxt = fs.readFileSync(path.join(dcRoot, 'engine', 'builder-tools.mjs'), 'utf8');
  const catalogsDir = path.join(dcRoot, 'catalogs');
  for (const file of fs.readdirSync(catalogsDir).filter((f) => f.endsWith('.json'))) {
    if (NON_RUNTIME_CATALOG_FILES.has(file)) continue;
    if (!btTxt.includes(`"${file}"`)) {
      violations.push(
        `[UNWIRED-CATALOG] packages/design-craft/catalogs/${file} is not registered in CATALOG_FILE_ALLOWLIST in engine/builder-tools.mjs.`
      );
    }
  }

  // 4. Optional packs manifest integrity (jailed paths, no symlink escape), trigger collision guard & plugin.json parity
  const packsDir = path.join(dcRoot, 'optional-packs');
  const pluginJson = JSON.parse(fs.readFileSync(path.join(dcRoot, 'plugin.json'), 'utf8'));
  const pluginPeers = new Map(
    (pluginJson.optionalPeers || []).filter((p) => p && typeof p.id === 'string').map((p) => [p.id, p])
  );
  const normList = (arr) => [...new Set((arr || []).map((v) => String(v).toLowerCase()))].sort();
  if (fs.existsSync(packsDir)) {
    const trigOwners = new Map();
    const diskPackIds = new Set();
    for (const ent of fs.readdirSync(packsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const packDir = path.join(packsDir, ent.name);
      const mp = path.join(packDir, 'manifest.json');
      if (!fs.existsSync(mp)) {
        violations.push(`[PACK-INVALID] Missing manifest.json in optional-packs/${ent.name}.`);
        continue;
      }
      const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
      diskPackIds.add(m.id);
      if (m.id !== ent.name) {
        violations.push(`[PACK-INVALID] optional-packs/${ent.name}/manifest.json id '${m.id}' != dir name.`);
      }
      const entryRel = m.skillEntry || 'SKILL.md';
      const entryFull = resolvePackPathJailed(packDir, entryRel);
      if (!entryFull || !fs.existsSync(entryFull) || fs.lstatSync(entryFull).isSymbolicLink()) {
        violations.push(`[PACK-INVALID] Missing or escaped skillEntry '${entryRel}' in optional-packs/${ent.name}.`);
      }
      for (const r of m.referencePaths || []) {
        const refFull = resolvePackPathJailed(packDir, r);
        if (!refFull || !fs.existsSync(refFull) || fs.lstatSync(refFull).isSymbolicLink()) {
          violations.push(`[PACK-INVALID] Missing or escaped reference '${r}' in optional-packs/${ent.name}.`);
        }
      }
      for (const trig of m.triggers || []) {
        const key = String(trig).toLowerCase();
        if (trigOwners.has(key) && trigOwners.get(key) !== m.id) {
          violations.push(`[PACK-COLLISION] Trigger '${trig}' shared by '${trigOwners.get(key)}' and '${m.id}'.`);
        }
        trigOwners.set(key, m.id);
      }
      const peer = pluginPeers.get(m.id);
      if (!peer) {
        violations.push(`[PACK-PLUGIN-DRIFT] optional-packs/${ent.name} is missing from plugin.json optionalPeers.`);
      } else {
        if (m.kind === 'local-jit-pack' && peer.localPath !== `optional-packs/${ent.name}`) {
          violations.push(`[PACK-PLUGIN-DRIFT] plugin.json '${m.id}' localPath='${peer.localPath}' != 'optional-packs/${ent.name}'.`);
        }
        if (Boolean(peer.defaultOptIn) !== Boolean(m.defaultOptIn)) {
          violations.push(`[PACK-PLUGIN-DRIFT] plugin.json '${m.id}' defaultOptIn mismatch vs manifest.json.`);
        }
        const mTrigs = normList(m.triggers);
        const pTrigs = normList(peer.triggers);
        if (JSON.stringify(mTrigs) !== JSON.stringify(pTrigs)) {
          violations.push(`[PACK-PLUGIN-DRIFT] plugin.json '${m.id}' triggers drifted from optional-packs/${ent.name}/manifest.json.`);
        }
        const mNegs = normList(m.negativeKeywords);
        const pNegs = normList(peer.negativeKeywords);
        if (JSON.stringify(mNegs) !== JSON.stringify(pNegs)) {
          violations.push(`[PACK-PLUGIN-DRIFT] plugin.json '${m.id}' negativeKeywords drifted from optional-packs/${ent.name}/manifest.json.`);
        }
      }
    }
    for (const [peerId, peer] of pluginPeers.entries()) {
      if (peer.kind === 'local-jit-pack' && !diskPackIds.has(peerId)) {
        violations.push(`[PACK-PLUGIN-DRIFT] plugin.json local-jit-pack '${peerId}' has no directory in optional-packs/.`);
      }
    }
  }
}

function main() {
  const violations = [];
  checkRootAgentsTable(violations);
  walkSrcTestLeaks(path.join(REPO_ROOT, 'src'), violations);
  checkLegacyAllowlistFreshness(violations);
  checkScopedAgentsFiles(violations);
  checkDesignCraftMetadataParity(violations);

  if (violations.length > 0) {
    console.error('\n❌ [verify-harness-hygiene] FAILED:\n' + violations.map((v) => `  - ${v}`).join('\n'));
    process.exit(1);
  }
  console.log('✅ [verify-harness-hygiene] PASS — 0 stale rules, 0 Story/Epic test filename leaks, scoped AGENTS.md & design-craft metadata healthy.');
}

main();
