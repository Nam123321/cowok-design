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
  const fullPath = path.join(REPO_ROOT, ROOT_AGENTS_PATH);
  if (!fs.existsSync(fullPath)) {
    violations.push(`[RULE-ROT] Missing ${ROOT_AGENTS_PATH}.`);
    return;
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  const lines = content.split(/\r?\n/);
  if (lines.length > MAX_ROOT_AGENTS_LINES) {
    violations.push(
      `[AGENTS-BLOAT] ${ROOT_AGENTS_PATH} has ${lines.length} lines (max ${MAX_ROOT_AGENTS_LINES}). ` +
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

function main() {
  const violations = [];
  checkRootAgentsTable(violations);
  walkSrcTestLeaks(path.join(REPO_ROOT, 'src'), violations);
  checkLegacyAllowlistFreshness(violations);
  checkScopedAgentsFiles(violations);

  if (violations.length > 0) {
    console.error('\n❌ [verify-harness-hygiene] FAILED:\n' + violations.map((v) => `  - ${v}`).join('\n'));
    process.exit(1);
  }
  console.log('✅ [verify-harness-hygiene] PASS — 0 stale rules, 0 Story/Epic test filename leaks, scoped AGENTS.md healthy.');
}

main();
