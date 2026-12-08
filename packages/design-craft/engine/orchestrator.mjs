import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNoShellInjection, assertSafePath, PathJailError, readJailedFile } from "./path-jail.mjs";

const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUNDLE_ROOT = path.resolve(ENGINE_DIR, "..");

function lstatIfExists(absPath, label = absPath) {
  let stat;
  try {
    stat = fs.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
  if (stat.isSymbolicLink()) {
    throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected by O_NOFOLLOW policy: '${label}'`);
  }
  return stat;
}

function resolveSafeProjectDir(projectDir, rootDir) {
  const rawCandidate = projectDir === undefined || projectDir === null || String(projectDir).trim() === ""
    ? (rootDir || process.cwd())
    : String(projectDir).trim();
  if (rootDir) {
    assertNoShellInjection(rawCandidate, "projectDir");
    if (rawCandidate.includes("\\") || rawCandidate.split("/").includes("..")) {
      return assertSafePath(rootDir, rawCandidate);
    }
    const absRoot = path.resolve(rootDir);
    const absCand = path.isAbsolute(rawCandidate)
      ? path.resolve(rawCandidate)
      : path.resolve(absRoot, rawCandidate);
    const rel = path.relative(absRoot, absCand);
    if (rel === "") {
      return assertSafePath(rootDir, ".");
    }
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return assertSafePath(rootDir, rawCandidate);
    }
    return assertSafePath(rootDir, rel.split(path.sep).join("/"));
  }
  assertNoShellInjection(rawCandidate, "projectDir");
  if (rawCandidate.includes("\\")) {
    throw new PathJailError("BACKSLASH_BLOCKED", `Backslash separator rejected in '${rawCandidate}'`);
  }
  if (rawCandidate.split("/").includes("..")) {
    throw new PathJailError("TRAVERSAL_BLOCKED", `Path traversal '..' rejected in '${rawCandidate}'`);
  }
  const absCand = path.resolve(rawCandidate);
  const stat = lstatIfExists(absCand, rawCandidate);
  return stat ? fs.realpathSync(absCand) : absCand;
}

export const WAVE_DEFINITIONS = {
  "wave-1": {
    wave: "wave-1",
    title: "Wave 1 — Brand Tokens, Motion Choreography & Shared Spine Lock",
    ownerAgent: "brand-stylist",
    coAgents: ["creative-motion-agent"],
    readOnly: false,
    surface: "spine",
    phases: ["L2", "L2.5"],
    skills: [
      "direct-brand-style",
      "oklch-palette",
      "typography",
      "reference-design-contract",
      "creative-direction",
      "parametric-motion-choreography",
      "surface-shader-fx",
    ],
    requiredTools: [
      "de-tokens-oklch",
      "de-catalog-lookup",
      "de-compile-motion",
      "de-lock-spine",
      "de-emit-make-it-yours",
    ],
  },
  "wave-1.5": {
    wave: "wave-1.5",
    title: "Wave 1.5 — Intent Framing, Userflow DAG & Monochrome Sketch",
    ownerAgent: "flow-architect",
    coAgents: [],
    readOnly: false,
    surface: "sketch",
    phases: ["L0", "L1"],
    skills: [
      "frame-intent",
      "surface-unknowns",
      "business-requirements-distiller",
      "map-userflow",
      "simulate-user",
      "guard-edge-cases",
      "sketch-monochrome",
      "ux-microcopy-and-i18n",
      "archify-diagram",
    ],
    requiredTools: ["de-phase-router", "de-intake", "de-scan-sketch"],
  },
  "wave-2a-web": {
    wave: "wave-2a-web",
    title: "Wave 2A — Launch Website Surface (Inherits Locked Spine)",
    ownerAgent: "ui-crafter",
    coAgents: ["creative-motion-agent"],
    readOnly: false,
    surface: "website",
    phases: ["L3"],
    skills: [
      "craft-screen",
      "creative-direction",
      "impeccable-polish",
      "responsive-and-a11y-craft",
      "guard-edge-cases",
    ],
    requiredTools: ["de-patch-dom", "qc-live-motion"],
  },
  "wave-2b-app": {
    wave: "wave-2b-app",
    title: "Wave 2B — Application Interface Surface (Inherits Locked Spine)",
    ownerAgent: "ui-crafter",
    coAgents: [],
    readOnly: false,
    surface: "fe-app",
    phases: ["L3"],
    skills: [
      "craft-screen",
      "dashboard-ux",
      "data-viz-storyteller",
      "responsive-and-a11y-craft",
      "guard-edge-cases",
    ],
    requiredTools: ["de-patch-dom", "qc-popular-coverage", "qc-live-motion"],
  },
  "wave-2c-deck": {
    wave: "wave-2c-deck",
    title: "Wave 2C — 16:9 Executive Presentation Surface (Inherits Locked Spine)",
    ownerAgent: "ui-crafter",
    coAgents: [],
    readOnly: false,
    surface: "slide-deck",
    phases: ["L3"],
    skills: [
      "craft-screen",
      "stageshow-slide",
      "data-viz-storyteller",
      "responsive-and-a11y-craft",
      "guard-edge-cases",
    ],
    requiredTools: ["de-patch-dom", "qc-layout-overflow", "qc-live-motion"],
  },
  "wave-3-audit": {
    wave: "wave-3-audit",
    title: "Wave 3 — Independent Read-Only Audit & Live Motion Proof",
    ownerAgent: "design-auditor",
    coAgents: [],
    readOnly: true,
    surface: "all",
    phases: ["L4"],
    skills: [
      "verify-handoff",
      "simulate-user",
      "guard-edge-cases",
      "self-healing-eval-gate",
    ],
    requiredTools: [
      "qc-a11y-contrast",
      "qc-anti-slop-linter",
      "qc-layout-overflow",
      "qc-chart-and-data",
      "qc-spec-parity",
      "qc-popular-coverage",
      "qc-live-motion",
    ],
  },
};

export const QUARANTINED_DEV_DESIGN_SKILLS = [
  "3dviz-pro-max",
  "archify",
  "brandkit",
  "design-consultation",
  "design-flow",
  "design-taste-frontend",
  "design-taste-frontend-v1",
  "gpt-taste",
  "high-end-visual-design",
  "impeccable",
  "industrial-brutalist-ui",
  "minimalist-ui",
  "stageshow",
  "ui-ux-pro-max",
];

export const FOREIGN_DRIFT_PATTERNS = [
  /\bckm:[a-z0-9-]+/gi,
  new RegExp(`\\.agent\\/skills\\/(?:${QUARANTINED_DEV_DESIGN_SKILLS.join("|")})(?:\\b|\\/)`, "gi"),
];

const SCOPE_FENCE_PROHIBITION_RX =
  /(?:Never invoke ckm:\*|NEVER read or cite ckm:\*|\*\*Forbidden:\*\*|banning\s+`?ckm:\*|\bStrict Quarantine\b|Quarantined Skills)/gi;

function parseMarkdownFenceOpener(line) {
  const m = String(line ?? "").match(/^\s*(`{3,}|~{3,})(.*)$/);
  if (!m) return null;
  const marker = m[1];
  return { char: marker[0], len: marker.length, info: m[2].trim() };
}

function isMatchingFenceCloser(line, activeFence) {
  if (!activeFence) return false;
  const re = new RegExp(`^\\s*${activeFence.char === "`" ? "`" : "~"}{${activeFence.len},}\\s*$`);
  return re.test(String(line ?? ""));
}

export function detectTranscriptForeignDrift(transcriptText) {
  const hits = [];
  let activeFence = null;
  let inScopeFenceBlock = false;
  for (const line of String(transcriptText ?? "").split(/\r?\n/)) {
    if (!activeFence) {
      const opener = parseMarkdownFenceOpener(line);
      if (opener) {
        activeFence = opener;
        inScopeFenceBlock = /^(?:scope-fence|quarantine-rule)\b/i.test(opener.info);
        continue;
      }
    } else if (isMatchingFenceCloser(line, activeFence)) {
      activeFence = null;
      inScopeFenceBlock = false;
      continue;
    } else if (inScopeFenceBlock) {
      continue;
    }
    const lineToScan = activeFence
      ? line
      : line.replace(SCOPE_FENCE_PROHIBITION_RX, " ");
    for (const pat of FOREIGN_DRIFT_PATTERNS) {
      pat.lastIndex = 0;
      const matches = lineToScan.match(pat) ?? [];
      for (const m of matches) {
        hits.push({ source: "transcript", match: m });
      }
    }
  }
  return hits;
}

export function loadLessonsIndex(bundleRoot = DEFAULT_BUNDLE_ROOT) {
  return JSON.parse(readJailedFile(bundleRoot, "lessons/index.json"));
}

function readSkillHeader(bundleRoot, slug) {
  const rel = `skills/${slug}/SKILL.md`;
  if (!lstatIfExists(path.join(bundleRoot, rel), rel)) return null;
  const raw = readJailedFile(bundleRoot, rel);
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = fmMatch ? fmMatch[1] : "";
  const catMatch = fm.match(/^category:\s*["']?([^"'\r\n]+)["']?/m);
  const descMatch = fm.match(/^description:\s*["']?([^"'\r\n]+)["']?/m);
  return {
    slug,
    uri: `cowok://design-craft/skills/${slug}`,
    category: catMatch ? catMatch[1].trim() : "craft",
    description: descMatch ? descMatch[1].trim() : "",
  };
}

export function inspectProjectSpineAndSpecs(projectDir, rootDir) {
  const resolvedProject = resolveSafeProjectDir(projectDir, rootDir);
  const cowokDir = path.join(resolvedProject, ".cowok-design");
  lstatIfExists(cowokDir, ".cowok-design");

  const specsDir = path.join(cowokDir, "specs");
  const spineDir = path.join(cowokDir, "spine");
  const makeItYoursPath = path.join(cowokDir, "make-it-yours.json");

  const specsStat = lstatIfExists(specsDir, ".cowok-design/specs");
  const specFiles = [];
  if (specsStat && specsStat.isDirectory()) {
    for (const entry of fs.readdirSync(specsDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in .cowok-design/specs: '${entry.name}'`);
      }
      if (entry.isFile() && entry.name.endsWith(".md")) {
        specFiles.push(entry.name);
      }
    }
    specFiles.sort();
  }

  const spineStat = lstatIfExists(spineDir, ".cowok-design/spine");
  const spineFiles = [];
  if (spineStat && spineStat.isDirectory()) {
    for (const entry of fs.readdirSync(spineDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in .cowok-design/spine: '${entry.name}'`);
      }
      spineFiles.push(entry.name);
    }
    spineFiles.sort();
  }

  let spineSha256 = null;
  try {
    const parsed = JSON.parse(readJailedFile(resolvedProject, ".cowok-design/spine/motion-spine.json"));
    spineSha256 = parsed?.spineSha256 ?? null;
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    spineSha256 = null;
  }

  const hasMakeItYours = Boolean(lstatIfExists(makeItYoursPath, ".cowok-design/make-it-yours.json"));
  const hasTokensCss = Boolean(lstatIfExists(path.join(spineDir, "tokens.css"), ".cowok-design/spine/tokens.css"));
  const hasSharedCss = Boolean(
    lstatIfExists(path.join(spineDir, "shared-components.css"), ".cowok-design/spine/shared-components.css")
  );

  return {
    projectDir: resolvedProject,
    specsPresent: specFiles,
    specsUris: specFiles.map((f) => `cowok://projects/current/specs/${f}`),
    spinePresent: spineFiles,
    spineSha256,
    hasMakeItYours,
    tokensCssPath: hasTokensCss ? ".cowok-design/spine/tokens.css" : null,
    sharedComponentsCssPath: hasSharedCss ? ".cowok-design/spine/shared-components.css" : null,
  };
}

/**
 * @param {{ wave: string, projectDir?: string, bundleRoot?: string, rootDir?: string }} [options]
 */
export function buildWaveOrchestrationBundle({
  wave,
  projectDir = process.cwd(),
  bundleRoot = DEFAULT_BUNDLE_ROOT,
  rootDir,
} = {}) {
  const waveKey = String(wave ?? "").trim();
  const def = WAVE_DEFINITIONS[waveKey];
  if (!def) {
    throw new Error(
      `Unsupported wave '${waveKey}'. Valid waves: ${Object.keys(WAVE_DEFINITIONS).join(", ")}`
    );
  }

  const agentRel = `agents/${def.ownerAgent}.md`;
  const agentContractMarkdown = lstatIfExists(path.join(bundleRoot, agentRel), agentRel)
    ? readJailedFile(bundleRoot, agentRel)
    : "";

  const slot1_roleContract = {
    slot: 1,
    name: "Role Contract & Scope Fence",
    wave: def.wave,
    title: def.title,
    ownerAgent: def.ownerAgent,
    coAgents: def.coAgents,
    readOnly: def.readOnly,
    agentUri: `cowok://design-craft/agents/${def.ownerAgent}`,
    scopeFence: {
      forbiddenSkillNamespaces: ["ckm:*"],
      forbiddenSkillDirectories: [".agent/skills/*"],
      requiredSkillSource: "cowok://design-craft/skills/<slug>",
      requiredLessonSource: "cowok://design-craft/lessons/<slug>",
      directive:
        "SCOPE FENCE: Strictly load design-craft skills and lessons via MCP resources/read or installed skills/<slug>/SKILL.md. Never invoke ckm:* skills or read .agent/skills/*.",
    },
    contractExcerpt: agentContractMarkdown.split(/\r?\n/).slice(0, 24).join("\n"),
  };

  const slot2_mandatorySkills = def.skills
    .map((slug) => readSkillHeader(bundleRoot, slug))
    .filter(Boolean);

  const slot3_lockedSpineAndSpecs = {
    slot: 3,
    name: "Locked Spine & Living Specs",
    ...inspectProjectSpineAndSpecs(projectDir, rootDir),
  };

  const lessonsIndex = loadLessonsIndex(bundleRoot);
  const allLessons = Array.isArray(lessonsIndex.lessons) ? lessonsIndex.lessons : [];
  let rankedLessons = allLessons.filter(
    (lesson) => Array.isArray(lesson.mandatoryForWaves) && lesson.mandatoryForWaves.includes(def.wave)
  );
  if (rankedLessons.length === 0 && def.wave === "wave-1.5") {
    rankedLessons = allLessons.filter((l) => ["01", "02", "03", "04"].includes(l.id));
  }
  const slot4_rankedMandatoryLessons = rankedLessons.map((lesson, idx) => ({
    rank: idx + 1,
    id: lesson.id,
    slug: lesson.slug,
    title: lesson.title,
    uri: `cowok://design-craft/lessons/${lesson.slug}`,
    phases: lesson.phases,
    mandatoryForWaves: lesson.mandatoryForWaves,
  }));

  const mcpServerPath = path.resolve(bundleRoot, "mcp", "server.mjs");
  const slot5_waveTargetAndGate = {
    slot: 5,
    name: "Wave Target Scope, MCP Command & Per-Wave Gate",
    wave: def.wave,
    surface: def.surface,
    phases: def.phases,
    mcpStdio: {
      command: "node",
      args: [mcpServerPath],
      env: {
        DESIGN_CRAFT_ROOT: slot3_lockedSpineAndSpecs.projectDir,
      },
    },
    requiredTools: def.requiredTools,
    perWaveGate: {
      verifyHmac: true,
      requireMcpTransport: true,
      minSkillsLoaded: slot2_mandatorySkills.length,
      minLessonsLoaded: slot4_rankedMandatoryLessons.length,
      requireSurfaceWaveReceipts: {
        surface: def.surface,
        waveId: def.wave,
        requiredTools: def.requiredTools,
      },
    },
  };

  return {
    schemaVersion: "1.0",
    wave: def.wave,
    title: def.title,
    slots: {
      slot1_roleContract,
      slot2_mandatorySkills,
      slot3_lockedSpineAndSpecs,
      slot4_rankedMandatoryLessons,
      slot5_waveTargetAndGate,
    },
  };
}

export function renderWaveOrchestrationMarkdown(bundle) {
  const { slot1_roleContract: s1, slot2_mandatorySkills: s2, slot3_lockedSpineAndSpecs: s3, slot4_rankedMandatoryLessons: s4, slot5_waveTargetAndGate: s5 } =
    bundle.slots;
  const lines = [
    `# ${bundle.title}`,
    "",
    `## Slot 1 — Role Contract & Scope Fence`,
    `- **Wave:** \`${s1.wave}\` | **Owner:** \`${s1.ownerAgent}\` (\`readOnly=${String(s1.readOnly)}\`)`,
    `- **Agent Contract URI:** \`${s1.agentUri}\``,
    `- **Scope Fence:** ${s1.scopeFence.directive}`,
    `- **Forbidden:** \`ckm:*\`, \`.agent/skills/*\``,
    "",
    `## Slot 2 — Mandatory Skills (${s2.length})`,
    ...s2.map((sk) => `- \`${sk.slug}\` (\`${sk.category}\`) — \`${sk.uri}\`: ${sk.description}`),
    "",
    `## Slot 3 — Locked Spine & Living Specs`,
    `- **Project Dir:** \`${s3.projectDir}\``,
    `- **Locked spineSha256:** \`${s3.spineSha256 ?? "NOT_YET_LOCKED"}\``,
    `- **Specs Present (${s3.specsPresent.length}):** ${s3.specsUris.join(", ") || "none"}`,
    `- **Spine Files (${s3.spinePresent.length}):** ${s3.spinePresent.join(", ") || "none"}`,
    "",
    `## Slot 4 — Ranked Mandatory Craft Lessons (${s4.length})`,
    ...s4.map((l) => `${l.rank}. **Lesson ${l.id} (${l.title})** — \`${l.uri}\``),
    "",
    `## Slot 5 — Wave Target Scope, MCP Command & Per-Wave Gate`,
    `- **Target Surface:** \`${s5.surface}\``,
    `- **MCP stdio Command:** \`${s5.mcpStdio.command} ${s5.mcpStdio.args.join(" ")}\``,
    `- **Required MCP Tools:** ${s5.requiredTools.map((t) => `\`${t}\``).join(", ")}`,
    `- **Per-Wave Gate:** \`verifyHmac=true\`, \`requireMcpTransport=true\`, \`minSkillsLoaded=${s5.perWaveGate.minSkillsLoaded}\`, \`minLessonsLoaded=${s5.perWaveGate.minLessonsLoaded}\``,
    "",
  ];
  return lines.join("\n");
}
