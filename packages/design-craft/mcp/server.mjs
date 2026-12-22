#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  appendSessionReceipt,
  appendSessionResourceEvent,
  BUILDER_TOOL_REGISTRY,
  computeFileSha256,
} from "../engine/builder-tools.mjs";
import {
  buildWaveOrchestrationBundle,
  loadLessonsIndex,
  renderWaveOrchestrationMarkdown,
  WAVE_DEFINITIONS,
} from "../engine/orchestrator.mjs";
import {
  generateFeedbackTicketCode,
  scrubFeedbackFields,
  VALID_FEEDBACK_CATEGORIES,
  VALID_FEEDBACK_CHANNELS,
  validateOptionalFeedbackEmail,
  writeFeedbackOutboxFile,
} from "../engine/feedback-scrubber.mjs";
import { QC_TOOL_REGISTRY } from "../engine/qc-tools.mjs";
import { assertNoShellInjection, PathJailError, readJailedFile } from "../engine/path-jail.mjs";

const MCP_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_ROOT = path.resolve(MCP_DIR, "..");

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "design-craft-mcp", version: "1.0.0" };
export const MAX_LINE_BYTES = 1_048_576;

const FEEDBACK_CATEGORIES = VALID_FEEDBACK_CATEGORIES;
const FEEDBACK_CHANNELS = VALID_FEEDBACK_CHANNELS;

export function cowokSubmitFeedback(args = {}, ctx = {}) {
  const category = String(args.category ?? "bug_report").trim();
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported feedback category '${category}'. Valid: ${FEEDBACK_CATEGORIES.join(", ")}`
    );
  }
  const envHost = String(ctx.env?.COWOK_PLUGIN_HOST ?? "").trim();
  const channel = String(args.channel ?? (FEEDBACK_CHANNELS.includes(envHost) ? envHost : "claude_code")).trim();
  if (!FEEDBACK_CHANNELS.includes(channel)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported feedback channel '${channel}'. Valid: ${FEEDBACK_CHANNELS.join(", ")}`
    );
  }
  const rawTitle = String(args.title ?? "").trim();
  const rawDesc = String(args.description ?? "").trim();
  if (rawTitle.length < 3 || rawTitle.length > 160) {
    throw new PathJailError("INVALID_PARAMS", "title must be 3..=160 characters");
  }
  if (rawDesc.length < 5 || rawDesc.length > 4000) {
    throw new PathJailError("INVALID_PARAMS", "description must be 5..=4000 characters");
  }

  const emailCheck = validateOptionalFeedbackEmail(args.email);
  if (!emailCheck.ok) {
    throw new PathJailError("INVALID_PARAMS", emailCheck.error);
  }

  const scrubbed = scrubFeedbackFields({
    title: rawTitle,
    description: rawDesc,
    locale: args.locale ?? "en-US",
    recentErrorCodes: Array.isArray(args.recentErrorCodes) ? args.recentErrorCodes : [],
    activeSkills: Array.isArray(args.activeSkills) ? args.activeSkills : [],
  });

  const ticketCode = generateFeedbackTicketCode();
  const airgapped = ["1", "true", "yes"].includes(String(ctx.env?.COWOK_AIRGAPPED ?? "").trim().toLowerCase());
  const record = {
    ticketCode,
    category,
    channel,
    title: scrubbed.title,
    description: scrubbed.description,
    contactEmail: emailCheck.value,
    status: "submitted",
    syncStatus: airgapped ? "local_only" : "queued",
    scrubbedRedactions: scrubbed.redactionCount,
    diagnostics: {
      appVersion: SERVER_INFO.version,
      channel,
      os: os.platform(),
      locale: scrubbed.locale,
      recentErrorCodes: scrubbed.recentErrorCodes,
      activeSkills: scrubbed.activeSkills,
      redactionCount: scrubbed.redactionCount,
    },
    createdAt: Date.now(),
  };

  if (ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    try {
      writeFeedbackOutboxFile(ctx.rootDir, ticketCode, record);
    } catch (err) {
      if (err instanceof PathJailError) {
        throw err;
      }
      if (!err || (err.code !== "EACCES" && err.code !== "EROFS")) {
        throw err;
      }
      // Non-fatal if workspace is read-only (EACCES/EROFS); scrubbed receipt is still returned.
    }
  }

  return { ok: true, ...record };
}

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

function loadDiscoveryCatalog(bundleRoot = BUNDLE_ROOT) {
  const items = [];
  const manifest = JSON.parse(readJailedFile(bundleRoot, "plugin.json"));
  const readinessSkillMap = manifest.readinessSkillMap ?? {};
  const skillPhases = new Map();
  for (const [phase, slugs] of Object.entries(readinessSkillMap)) {
    for (const slug of slugs ?? []) {
      const list = skillPhases.get(slug) ?? [];
      if (!list.includes(phase)) list.push(phase);
      skillPhases.set(slug, list);
    }
  }

  const skillsDir = path.join(bundleRoot, "skills");
  if (lstatIfExists(skillsDir, "skills")) {
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in skills/: '${entry.name}'`);
      }
      if (!entry.isDirectory()) continue;
      const skillRel = `skills/${entry.name}/SKILL.md`;
      if (!lstatIfExists(path.join(bundleRoot, skillRel), skillRel)) continue;
      const raw = readJailedFile(bundleRoot, skillRel);
      const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
      const desc = fm.match(/^description:\s*["']?([^"'\r\n]+)["']?/m)?.[1]?.trim() ?? "";
      const cat = fm.match(/^category:\s*["']?([^"'\r\n]+)["']?/m)?.[1]?.trim() ?? "craft";
      const tagsLine = fm.match(/^tags:\s*\[([^\]]+)\]/m)?.[1] ?? "";
      const tags = tagsLine
        .split(",")
        .map((t) => t.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      items.push({
        kind: "skill",
        id: entry.name,
        slug: entry.name,
        category: cat,
        title: entry.name,
        description: desc,
        phases: skillPhases.get(entry.name) ?? [],
        tags,
        uri: `cowok://design-craft/skills/${entry.name}`,
      });
    }
  }

  try {
    const lessonsIndex = loadLessonsIndex(bundleRoot);
    for (const lesson of lessonsIndex.lessons ?? []) {
      items.push({
        kind: "lesson",
        id: lesson.id,
        slug: lesson.slug,
        title: lesson.title,
        description: lesson.description,
        phases: lesson.phases ?? [],
        agents: lesson.agents ?? [],
        triggers: lesson.triggers ?? [],
        mandatoryForWaves: lesson.mandatoryForWaves ?? [],
        uri: `cowok://design-craft/lessons/${lesson.slug}`,
      });
    }
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    // Fallback if lessons/index.json is unavailable.
  }

  const agentsDir = path.join(bundleRoot, "agents");
  if (lstatIfExists(agentsDir, "agents")) {
    for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in agents/: '${entry.name}'`);
      }
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const file = entry.name;
      const slug = file.replace(/\.md$/, "");
      const raw = readJailedFile(bundleRoot, `agents/${file}`);
      const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
      const role = fm.match(/^role:\s*(.+)$/m)?.[1]?.trim() ?? slug;
      const readOnly = /^read_only:\s*true\s*$/m.test(fm);
      items.push({
        kind: "agent",
        id: slug,
        slug,
        title: role,
        description: `${role} (${readOnly ? "read-only auditor" : "scoped writer"})`,
        phases: [],
        uri: `cowok://design-craft/agents/${slug}`,
      });
    }
  }

  const catalogsDir = path.join(bundleRoot, "catalogs");
  if (lstatIfExists(catalogsDir, "catalogs")) {
    for (const entry of fs.readdirSync(catalogsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in catalogs/: '${entry.name}'`);
      }
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const file = entry.name;
      const slug = file.replace(/\.json$/, "");
      let purpose = `Catalog ${slug}`;
      try {
        const parsed = JSON.parse(readJailedFile(bundleRoot, `catalogs/${file}`));
        if (typeof parsed?.purpose === "string" && parsed.purpose.trim()) {
          purpose = parsed.purpose.trim();
        }
      } catch (err) {
        if (err instanceof PathJailError) throw err;
        // Ignore parse failures in optional catalog metadata.
      }
      items.push({
        kind: "catalog",
        id: slug,
        slug,
        title: slug,
        description: purpose,
        phases: [],
        uri: `cowok://design-craft/catalogs/${slug}`,
      });
    }
    const dsIndexPath = path.join(catalogsDir, "design-systems", "index.json");
    if (fs.existsSync(dsIndexPath)) {
      try {
        const dsData = JSON.parse(readJailedFile(bundleRoot, "catalogs/design-systems/index.json"));
        const dsTotal = Number(dsData.count ?? dsData.items?.length ?? 0);
        items.push({
          kind: "catalog",
          id: "design-systems",
          slug: "design-systems",
          title: `Design Systems (${dsTotal} MIT)`,
          description: `Offline library of ${dsTotal} bundled web & mobile brand design systems (VoltAgent/awesome-design-md + komako-workshop/stringers). Query with de-catalog-lookup.`,
          phases: ["L1", "L2", "L3"],
          uri: "cowok://design-craft/catalogs/design-systems",
        });
      } catch (err) {
        if (err instanceof PathJailError) throw err;
      }
    }
    if (fs.existsSync(path.join(catalogsDir, "motion-standard-core.md"))) {
      items.push({
        kind: "catalog",
        id: "motion-standard-core",
        slug: "motion-standard-core",
        title: "Motion Standard (Token-Lean Core)",
        description: "Compact ~550-token motion rules (curves, springs, durations, reduced motion, readable share format).",
        phases: ["L2", "L3", "L4"],
        uri: "cowok://design-craft/catalogs/motion-standard-core",
      });
    }
  }

  const recipesDir = path.join(bundleRoot, "references", "landing-motion-recipes");
  if (lstatIfExists(recipesDir, "references/landing-motion-recipes")) {
    for (const entry of fs.readdirSync(recipesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) {
        throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in references/landing-motion-recipes/: '${entry.name}'`);
      }
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const slug = entry.name.replace(/\.md$/, "");
      items.push({
        kind: "reference",
        id: slug,
        slug,
        title: slug,
        description: `Clean-room landing motion recipe: ${slug}`,
        phases: ["L2.5", "L3"],
        uri: `cowok://design-craft/references/landing-motion-recipes/${slug}`,
      });
    }
  }

  return items;
}

export function cowokDiscover(args = {}, ctx = {}) {
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const phase = typeof args.phase === "string" ? args.phase.trim().toUpperCase() : "";
  const kind = typeof args.kind === "string" ? args.kind.trim().toLowerCase() : "all";
  const limit = Number.isFinite(Number(args.limit)) ? Math.max(1, Math.min(100, Math.trunc(Number(args.limit)))) : 20;

  const catalog = loadDiscoveryCatalog(BUNDLE_ROOT);
  const filtered = catalog.filter((item) => {
    if (kind && kind !== "all" && item.kind !== kind) return false;
    if (phase && (!Array.isArray(item.phases) || !item.phases.some((p) => p.toUpperCase() === phase))) {
      return false;
    }
    if (query) {
      const haystack = JSON.stringify(item).toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return {
    ok: true,
    tool: "cowok_discover",
    query,
    phase: phase || null,
    kind,
    totalMatched: filtered.length,
    items: filtered.slice(0, limit),
  };
}

const ALL_TOOLS = {
  ...BUILDER_TOOL_REGISTRY,
  "detect-3d": BUILDER_TOOL_REGISTRY["de-detect-3d"],
  "serve-preview": BUILDER_TOOL_REGISTRY["de-serve-preview"],
  de_prep_media: BUILDER_TOOL_REGISTRY["de-prep-media"],
  de_design_loop: BUILDER_TOOL_REGISTRY["de-design-loop"],
  ...QC_TOOL_REGISTRY,
  cowok_discover: cowokDiscover,
  cowok_submit_feedback: cowokSubmitFeedback,
};

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TOOL_DESCRIPTIONS = {
  "de-phase-router": "3-Layer deterministic trigger router (NEW_DELIVERABLE skipping L2 when Tier-1 Brand is CONFIRMED, UPDATE_ACTIVE_DELIVERABLE, PROMOTE_TO_PROJECT_T1, Same-Kind Ambiguity Gate, and legacy modes).",
  "de-intake": "Normalizes project brief, outputTrack, custom themeModes, and jailed files into cognitive-state.json.",
  "de-scan-sketch": "Scans wireframe HTML for semantic landmarks, data-ff-id anchors, and interactive state coverage.",
  "de-tokens-oklch": "Generates perceptual OKLCH semantic tokens strictly for user-requested themeModes.",
  "de-brand-preview": "Renders an interactive HTML brand showcase strictly for requested themeModes.",
  "de-extract-contract": "Builds Design-Only Keep/Change/Do-Not-Copy reference contracts with offline archetype fallback.",
  "de-patch-dom": "Surgically patches HTML elements by data-ff-id inside the Zero-Trust Path Jail.",
  "de-catalog-lookup": `Queries clean-room motion-archetypes, motion-feels, surface-fx-uniforms, craft-recipes, popular component, reference-archetypes, awesome-re-ui-catalog, domain blueprint, and bundled web & mobile design-systems catalogs.`,
  "de-compile-motion": "Compiles parametric motion archetypes into deterministic spring linear() curves, Park-Miller LCG stagger order, CSS keyframes, and reduced-motion JS bootstrap.",
  "de-lock-spine": "Locks Wave 1 Shared Design Spine (tokens.css, shared-components.css, motion-spine.json separating commonBehaviors vs climaxScenes, asset-manifest.json) with canonical spineSha256.",
  "de-emit-make-it-yours": "Emits machine-validated .cowok-design/make-it-yours.json customization manifest binding copy, brand, focalAnchor, productLayers, and pacing slots.",
  "de-detect-3d": "Scans HTML, JS, and files for WebGL/Three.js/GLSL/R3F and local HTTP runtime signals (.glb/.gltf/.wasm, ES modules, relative fetch).",
  "detect-3d": "Alias for de-detect-3d: scans HTML, JS, and files for WebGL/Three.js/GLSL/R3F and local HTTP runtime signals.",
  "de-serve-preview": "Validates loopback preview directory and Prohibited Port isolation, returning the zero-dependency serve-preview plan and verify precedence.",
  "serve-preview": "Alias for de-serve-preview: validates loopback preview directory and Prohibited Port isolation.",
  "de-prep-media": "Validates and normalizes L2.4 media-manifest.json with focalAnchor {x, y, radius} and strict photorealism boundary enforcement.",
  de_prep_media: "Alias for de-prep-media: validates L2.4 media-manifest.json and enforces photorealism boundary.",
  "de-design-loop": "Initializes and records bounded L3<->L4 design loop iterations (QUALITY_BAR.json, ISSUES.json, LOOP_STATE.json, max 3 iterations, regression detection).",
  de_design_loop: "Alias for de-design-loop: manages bounded L3<->L4 design loop state and regression detection.",
  "de-deliverable-capsule": "Creates, lists, reads, and binds Tier-2 Deliverable Capsules (.cowok-design/deliverables/<kind>/<slug>/{BLUEPRINT.md,...,artifact.json}) and updates PROJECT_CONTEXT.md Deliverable Index.",
  "de-promote-pattern": "Manages Tier-1 PATTERN_LIBRARY.md with Zero Auto-Promote guard (collect writes COLLECTED/REFERENCE only; promote/demote manages PROMOTED/MANDATORY with applies_to).",
  "de-chart-scaffold": "Generates a zero-CDN, concentric-radius HTML+SVG bar, comparison, or telemetry chart inheriting CSS tokens with Pre-Attentive Spotlight, tabular-nums, Overview/Matrix views, and escaped inputs.",
  "de-diagram-scaffold": "Generates a zero-CDN, responsive viewBox SVG architecture, flow, or optical cross-section diagram container with CSS variables, arrow markers, caption legend, and escaped inputs.",
  "de-design-system-audit": "Deterministically audits project HTML/CSS against a selected bundled design system's palette roles, typography stacks, semantic structure, and Do/Don't DNA rules.",
  "qc-a11y-contrast": "Audits OKLCH and hex color pairs against WCAG 2.1 AA/AAA contrast ratios.",
  "qc-anti-slop-linter": "Detects internal jargon (BYOS, CRDT, SSOT), placeholders, Tailwind dark: overrides, and raw hex leaks.",
  "qc-layout-overflow": "Detects horizontal/vertical viewport overflow and element overlap across Desktop, Mobile, and 16:9 Slides.",
  "qc-chart-and-data": "Validates chart titles, units, finite data points, accessible labels, and pie/donut slice caps.",
  "qc-spec-parity": "Measures coverage parity between declared spec requirements and actual screens/states/themeModes.",
  "qc-popular-coverage": "Evaluates reuse of canonical popular FE or 16:9 Deck catalog components.",
  "qc-live-motion": "Verifies M-LIVE-01..04 contracts, sibling bounding-box overlap collisions, WAAPI fill traps, favicon parity, Wave 1 spineSha256 inheritance, HMAC-SHA256 provenance, and surface/wave Tool-Call Receipts.",
  "qc-fx-runtime-parity": "Audits R48..R54 static parity contracts (CSS backdrop root trap, WebGL context cap/fallback, split-text a11y parity, GPU-only motion properties, external CDN egress guard, prefers-reduced-motion active guard, and 1280x720 short-wide fit).",
  cowok_discover:
    "Searches all 24 design-craft skills, 24 craft lessons (lessons/index.json), 6 agents, catalogs (including bundled web & mobile design-systems and motion-feels), and motion recipes by query, readiness phase (L0..L4), and kind.",
  cowok_submit_feedback:
    "Submits a Zero-PII scrubbed non-tech bug report, feature request, skill/template request, or question attributed to the host channel (claude_code, codex, antigravity, cursor, cowok_ai, cli, desktop, docker).",
};

const OUTPUT_TRACK_ENUM = ["app-fe-ui", "app-fe-be", "presentation-16-9"];
const ENTRY_MODE_ENUM = [
  "GREENFIELD",
  "ADD_FEATURE",
  "REVAMP",
  "MICRO_POLISH",
  "DECK_FROM_APP",
  "NEW_DELIVERABLE",
  "UPDATE_ACTIVE_DELIVERABLE",
  "PROMOTE_TO_PROJECT_T1",
];

export const TOOL_INPUT_SCHEMAS = {
  "de-phase-router": {
    type: "object",
    properties: {
      entryMode: { type: "string", enum: ENTRY_MODE_ENUM },
      prompt: { type: "string" },
      promptText: { type: "string" },
      outputTrack: { type: "string", enum: OUTPUT_TRACK_ENUM },
      autoPilot: { type: "boolean" },
      inheritedHeritagePackId: { type: ["string", "null"] },
      newDeliverable: { type: "boolean" },
      intentChip: { type: ["string", "null"] },
      deliverableKind: { type: "string", enum: ["app", "website", "deck"] },
      kind: { type: "string", enum: ["app", "website", "deck"] },
      projectBrandStatus: { type: "string", enum: ["CONFIRMED", "INFERRED", "MISSING"] },
      hasQuote: { type: "boolean" },
      quotedTargets: { type: "array", items: { type: "string" } },
      activeDeliverable: {
        type: ["object", "null"],
        properties: {
          kind: { type: "string", enum: ["app", "website", "deck"] },
          slug: { type: "string" },
          capsuleId: { type: "string" },
        },
        additionalProperties: false,
      },
      newAttachments: {
        type: "array",
        items: {
          oneOf: [
            { type: "string" },
            {
              type: "object",
              properties: {
                name: { type: "string" },
                fileName: { type: "string" },
                path: { type: "string" },
                ext: { type: "string" },
                mimeType: { type: "string" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
    },
    additionalProperties: false,
  },
  "de-intake": {
    type: "object",
    properties: {
      projectId: { type: "string", minLength: 1, maxLength: 128 },
      outputTrack: { type: "string", enum: OUTPUT_TRACK_ENUM },
      entryMode: { type: "string", enum: ENTRY_MODE_ENUM },
      prompt: { type: "string" },
      themeModes: { type: "array", items: { type: "string" } },
      files: { type: "array", items: { type: "string" }, maxItems: 12 },
      domainBlueprintId: { type: "string" },
      referenceApps: { type: "array", items: { type: "string" }, maxItems: 5 },
      inheritedHeritagePackId: { type: ["string", "null"] },
      autoPilot: { type: "boolean" },
    },
    additionalProperties: false,
  },
  "de-scan-sketch": {
    type: "object",
    properties: {
      html: { type: "string" },
      filePath: { type: "string" },
    },
    additionalProperties: false,
  },
  "de-tokens-oklch": {
    type: "object",
    required: ["themeModes"],
    properties: {
      themeModes: { type: "array", minItems: 1, items: { type: "string" } },
      brandHue: { type: "number" },
      accentChroma: { type: "number" },
      anchorHex: { type: "string" },
      bgAnchorHex: { type: "string" },
    },
    additionalProperties: false,
  },
  "de-brand-preview": {
    type: "object",
    required: ["themeModes"],
    properties: {
      themeModes: { type: "array", minItems: 1, items: { type: "string" } },
      brandName: { type: "string" },
      brandHue: { type: "number" },
      accentChroma: { type: "number" },
      anchorHex: { type: "string" },
      bgAnchorHex: { type: "string" },
      outputPath: { type: "string" },
      themes: {
        type: "object",
        additionalProperties: {
          type: "object",
          properties: {
            mode: { type: "string" },
            polarity: { type: "string", enum: ["high-luminance", "low-luminance"] },
            tokens: {
              type: "object",
              additionalProperties: { type: "string" },
            },
          },
          additionalProperties: false,
        },
      },
      css: { type: "string" },
    },
    additionalProperties: false,
  },
  "de-extract-contract": {
    type: "object",
    properties: {
      fetchUrl: { type: "string" },
      referenceName: { type: "string" },
      archetypeId: { type: "string" },
      reaEvidence: {
        type: "object",
        properties: {
          observations: {
            type: "array",
            items: {
              type: "object",
              properties: {
                aspect: { type: "string" },
                value: { type: "string" },
                source: { type: "string", enum: ["observed", "provided", "inferred"] },
              },
              additionalProperties: false,
            },
          },
          keep: { type: "array", items: { type: "string" } },
          change: { type: "array", items: { type: "string" } },
          doNotCopy: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  },
  "de-patch-dom": {
    type: "object",
    properties: {
      html: { type: "string" },
      filePath: { type: "string" },
      writeBack: { type: "boolean" },
      patches: {
        type: "array",
        items: {
          type: "object",
          required: ["targetId", "op"],
          properties: {
            targetId: { type: "string" },
            op: { type: "string", enum: ["setText", "replaceInnerHtml", "setAttr", "addClass"] },
            value: { type: "string" },
            attr: { type: "string" },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  "de-catalog-lookup": {
    type: "object",
    properties: {
      catalog: {
        type: "string",
        enum: [
          "motion-archetypes",
          "motion-feels",
          "surface-fx-uniforms",
          "craft-recipes",
          "popular-components.fe",
          "popular-components.deck",
          "domain-blueprints",
          "reference-archetypes",
          "awesome-re-ui-catalog",
          "surface-skins-oklch",
          "design-systems",
          "design-system-slices",
          "all",
        ],
      },
      query: { type: "string" },
      category: { type: "string" },
      themeMode: { type: "string" },
      sliceKind: { type: "string", enum: ["components", "typography", "palettes", "qcPrinciples"] },
      slug: { type: "string" },
      surface: { type: "string", enum: ["website", "fe-app", "slide-deck"] },
      limit: { type: "number", minimum: 1, maximum: 100 },
    },
    additionalProperties: false,
  },
  "de-compile-motion": {
    type: "object",
    properties: {
      archetype: { type: "string" },
      surface: { type: "string", enum: ["website", "fe-app", "slide-deck"] },
      ease: {
        type: "string",
        enum: ["snappy", "editorialOut", "cinematic", "expoInOut", "tactileSnap"],
      },
      useSpring: { type: "boolean" },
      k: { type: "number" },
      p1: { type: "number" },
      p2: { type: "number" },
      p3: { type: "number" },
      staggerMs: { type: "number" },
      seed: { type: "number" },
      count: { type: "number", minimum: 1, maximum: 64 },
      emitClimaxModule: { type: "boolean" },
      climaxPreset: {
        type: "string",
        enum: [
          "volumetric-violet-rays",
          "flip-live-kanban",
          "shared-bento-underglow",
          "prism-beam-particles",
          "all",
        ],
      },
      spring: {
        type: "object",
        properties: {
          stiffness: { type: "number" },
          damping: { type: "number" },
          mass: { type: "number" },
        },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  },
  "qc-a11y-contrast": {
    type: "object",
    required: ["pairs"],
    properties: {
      pairs: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["fg", "bg"],
          properties: {
            name: { type: "string" },
            fg: { type: "string" },
            bg: { type: "string" },
            largeText: { type: "boolean" },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  "qc-anti-slop-linter": {
    type: "object",
    properties: {
      content: { type: "string" },
      filePath: { type: "string" },
      allowRawHex: { type: "boolean" },
    },
    additionalProperties: false,
  },
  "qc-layout-overflow": {
    type: "object",
    properties: {
      preset: { type: "string", enum: ["desktop", "mobile", "slide-16-9"] },
      viewport: {
        type: "object",
        properties: {
          width: { type: "number" },
          height: { type: "number" },
          checkVertical: { type: "boolean" },
        },
        additionalProperties: false,
      },
      boxes: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "x", "y", "width", "height"],
          properties: {
            id: { type: "string" },
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
            layer: { type: "number" },
          },
          additionalProperties: false,
        },
      },
      html: { type: "string" },
    },
    additionalProperties: false,
  },
  "qc-chart-and-data": {
    type: "object",
    required: ["charts"],
    properties: {
      charts: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["series"],
          properties: {
            id: { type: "string" },
            type: { type: "string" },
            title: { type: "string" },
            ariaLabel: { type: "string" },
            unit: { type: "string" },
            series: {
              type: "array",
              items: {
                oneOf: [
                  { type: "number" },
                  {
                    type: "object",
                    required: ["value"],
                    properties: {
                      label: { type: "string" },
                      value: { type: "number" },
                    },
                    additionalProperties: false,
                  },
                ],
              },
            },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  "qc-spec-parity": {
    type: "object",
    properties: {
      requiredScreens: { type: "array", items: { type: "string" } },
      requiredStates: { type: "array", items: { type: "string" } },
      requiredThemeModes: { type: "array", items: { type: "string" } },
      requiredComponents: { type: "array", items: { type: "string" } },
      actualScreens: { type: "array", items: { type: "string" } },
      actualStates: { type: "array", items: { type: "string" } },
      actualThemeModes: { type: "array", items: { type: "string" } },
      actualComponents: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  "qc-popular-coverage": {
    type: "object",
    properties: {
      outputTrack: { type: "string", enum: OUTPUT_TRACK_ENUM },
      usedComponents: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  "de-lock-spine": {
    type: "object",
    required: ["components", "commonBehaviors"],
    properties: {
      projectName: { type: "string" },
      themeModes: { type: "array", items: { type: "string" } },
      tokensCss: { type: "string" },
      sharedComponentsCss: { type: "string" },
      brandSpecPath: { type: "string" },
      climaxFxJs: { type: "string" },
      components: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", minLength: 1 },
            tier: { type: "string" },
            name: { type: "string" },
            role: { type: "string" },
            selector: { type: "string" },
            surface: { type: "string" },
            description: { type: "string" },
          },
          additionalProperties: false,
        },
      },
      commonBehaviors: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", minLength: 1 },
            durationMs: { type: "number" },
            archetype: { type: "string" },
            easing: { type: "string" },
            staggerMs: { type: "number" },
            surface: { type: "string" },
            description: { type: "string" },
          },
          additionalProperties: false,
        },
      },
      climaxScenes: {
        type: "array",
        items: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", minLength: 1 },
            trigger: { type: "string" },
            preset: { type: "string" },
            durationMs: { type: "number" },
            surface: { type: "string" },
            description: { type: "string" },
          },
          additionalProperties: false,
        },
      },
      assets: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "path"],
          properties: {
            id: { type: "string", minLength: 1 },
            path: { type: "string", minLength: 1 },
            sha256: { type: "string" },
            mimeType: { type: "string" },
            width: { type: "number" },
            height: { type: "number" },
          },
          additionalProperties: false,
        },
      },
      writeFiles: { type: "boolean" },
    },
    additionalProperties: false,
  },
  "de-emit-make-it-yours": {
    type: "object",
    required: ["slots"],
    properties: {
      projectName: { type: "string" },
      spineSha256: { type: "string" },
      slots: {
        type: "object",
        properties: {
          copy: {
            type: "array",
            items: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", minLength: 1 },
                label: { type: "string" },
                targetSelectorOrFfId: { type: "string" },
                cssVarOrConfigKey: { type: "string" },
                defaultValue: { type: ["string", "number", "boolean", "object", "array", "null"] },
                type: { type: "string" },
                description: { type: "string" },
              },
              additionalProperties: false,
            },
          },
          brand: {
            type: "array",
            items: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", minLength: 1 },
                label: { type: "string" },
                targetSelectorOrFfId: { type: "string" },
                cssVarOrConfigKey: { type: "string" },
                defaultValue: { type: ["string", "number", "boolean", "object", "array", "null"] },
                type: { type: "string" },
                description: { type: "string" },
              },
              additionalProperties: false,
            },
          },
          focalAnchor: {
            type: "array",
            items: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", minLength: 1 },
                label: { type: "string" },
                targetSelectorOrFfId: { type: "string" },
                cssVarOrConfigKey: { type: "string" },
                defaultValue: { type: ["string", "number", "boolean", "object", "array", "null"] },
                type: { type: "string" },
                description: { type: "string" },
              },
              additionalProperties: false,
            },
          },
          productLayers: {
            type: "array",
            items: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", minLength: 1 },
                label: { type: "string" },
                targetSelectorOrFfId: { type: "string" },
                cssVarOrConfigKey: { type: "string" },
                defaultValue: { type: ["string", "number", "boolean", "object", "array", "null"] },
                type: { type: "string" },
                description: { type: "string" },
              },
              additionalProperties: false,
            },
          },
          pacing: {
            type: "array",
            items: {
              type: "object",
              required: ["id"],
              properties: {
                id: { type: "string", minLength: 1 },
                label: { type: "string" },
                targetSelectorOrFfId: { type: "string" },
                cssVarOrConfigKey: { type: "string" },
                defaultValue: { type: ["string", "number", "boolean", "object", "array", "null"] },
                type: { type: "string" },
                description: { type: "string" },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
      writeFile: { type: "boolean" },
    },
    additionalProperties: false,
  },
  "qc-live-motion": {
    type: "object",
    properties: {
      html: { type: "string" },
      filePath: { type: "string" },
      expectedSpineSha256: { type: "string" },
      requireReceipts: { type: "array", items: { type: "string" } },
      observedReceipts: { type: "array", items: { type: "string" } },
      verifyHmac: { type: "boolean" },
      requireMcpTransport: { type: "boolean" },
      requireForensicGates: { type: "boolean" },
      videoArtifacts: {
        type: "array",
        items: {
          oneOf: [
            { type: "string" },
            {
              type: "object",
              properties: {
                path: { type: "string" },
                file: { type: "string" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
      minSkillsLoaded: { type: "number", minimum: 0 },
      minLessonsLoaded: { type: "number", minimum: 0 },
      traceFrames: { type: "array", items: { type: "array" } },
      actFrame: { type: "number" },
      easingSample: { type: "array", items: { type: "number" } },
      requireSurfaceWaveReceipts: {
        type: "object",
        properties: {
          surface: { type: "string" },
          waveId: { type: "string" },
          requiredTools: { type: "array", items: { type: "string" } },
          targetHtmlSha256: { type: "string" },
        },
        additionalProperties: false,
      },
      siblingBoxes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            group: { type: "string" },
            items: {
              type: "array",
              items: {
                type: "object",
                required: ["id", "x", "y", "width", "height"],
                properties: {
                  id: { type: "string" },
                  x: { type: "number" },
                  y: { type: "number" },
                  width: { type: "number" },
                  height: { type: "number" },
                },
                additionalProperties: false,
              },
            },
          },
          additionalProperties: false,
        },
      },
      liveMetrics: {
        type: "object",
        properties: {
          consoleErrors: { type: "array", items: { type: "string" } },
          pageErrors: { type: "array", items: { type: "string" } },
          horizontalOverflowPx: { type: "number" },
          motionDeltas: {
            type: "object",
            additionalProperties: { type: ["boolean", "number", "string"] },
          },
          requireLiveAmbient: { type: "boolean" },
          idlePixelDelta: { type: "number" },
          computedDisplayFont: { type: "string" },
          forbiddenDisplayFonts: { type: "array", items: { type: "string" } },
          observedBrandHueDeg: { type: "number" },
          expectedBrandHueDeg: { type: "number" },
          maxHueDeltaDeg: { type: "number" },
          shannonEntropy: { type: "number" },
          domShaBefore: { type: "string" },
          domShaAfter: { type: "string" },
          buttonExhaustivePass: { type: "boolean" },
          buttonChecksTotal: { type: "number" },
          buttonChecksPassed: { type: "number" },
          causalPendingBlocked: { type: "boolean" },
          causalStatus: { type: "string" },
          videoArtifacts: {
            type: "array",
            items: { type: "string" },
          },
        },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
  },
  "qc-fx-runtime-parity": {
    type: "object",
    properties: {
      html: { type: "string" },
      content: { type: "string" },
      filePath: { type: "string" },
    },
    additionalProperties: false,
  },
  "de-detect-3d": {
    type: "object",
    properties: {
      html: { type: "string" },
      code: { type: "string" },
      filePath: { type: "string" },
      dir: { type: "string" },
      files: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  "detect-3d": {
    type: "object",
    properties: {
      html: { type: "string" },
      code: { type: "string" },
      filePath: { type: "string" },
      dir: { type: "string" },
      files: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  "de-serve-preview": {
    type: "object",
    properties: {
      dir: { type: "string" },
      port: { type: "number", minimum: 0, maximum: 65535 },
      ttlMs: { type: "number", minimum: 250, maximum: 3600000 },
    },
    additionalProperties: false,
  },
  "serve-preview": {
    type: "object",
    properties: {
      dir: { type: "string" },
      port: { type: "number", minimum: 0, maximum: 65535 },
      ttlMs: { type: "number", minimum: 250, maximum: 3600000 },
    },
    additionalProperties: false,
  },
  "de-prep-media": {
    type: "object",
    required: ["slots"],
    properties: {
      project: { type: "string" },
      projectName: { type: "string" },
      outputPath: { type: "string" },
      writeFile: { type: "boolean" },
      slots: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["slotId", "kind", "provenance", "assetPath"],
          properties: {
            slotId: { type: "string", minLength: 1 },
            kind: {
              type: "string",
              enum: ["photorealistic-human", "product-studio", "optical-layers", "abstract-shader", "ui-mockup"],
            },
            provenance: {
              type: "string",
              enum: ["user-supplied", "ai-generated", "procedural-code", "shader-realtime"],
            },
            assetPath: { type: "string", minLength: 1 },
            width: { type: "number" },
            height: { type: "number" },
            format: { type: "string" },
            userConfirmed: { type: "boolean" },
            prepMode: { type: "string", minLength: 2, maxLength: 48 },
            producerKind: {
              type: "string",
              enum: ["builtin_prep_lab", "de_prep_media_cli", "agent_custom_script", "user_upload"],
            },
            outputSha256: { type: "string" },
            focalAnchor: {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                r: { type: "number" },
                radius: { type: "number" },
              },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  de_prep_media: {
    type: "object",
    required: ["slots"],
    properties: {
      project: { type: "string" },
      projectName: { type: "string" },
      outputPath: { type: "string" },
      writeFile: { type: "boolean" },
      slots: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["slotId", "kind", "provenance", "assetPath"],
          properties: {
            slotId: { type: "string", minLength: 1 },
            kind: {
              type: "string",
              enum: ["photorealistic-human", "product-studio", "optical-layers", "abstract-shader", "ui-mockup"],
            },
            provenance: {
              type: "string",
              enum: ["user-supplied", "ai-generated", "procedural-code", "shader-realtime"],
            },
            assetPath: { type: "string", minLength: 1 },
            width: { type: "number" },
            height: { type: "number" },
            format: { type: "string" },
            userConfirmed: { type: "boolean" },
            prepMode: { type: "string", minLength: 2, maxLength: 48 },
            producerKind: {
              type: "string",
              enum: ["builtin_prep_lab", "de_prep_media_cli", "agent_custom_script", "user_upload"],
            },
            outputSha256: { type: "string" },
            focalAnchor: {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                r: { type: "number" },
                radius: { type: "number" },
              },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  "de-design-loop": {
    type: "object",
    properties: {
      action: { type: "string", enum: ["init", "record", "status"] },
      projectName: { type: "string" },
      runId: { type: "string" },
      loopDir: { type: "string" },
      maxIterations: { type: "number", minimum: 1, maximum: 3 },
      minScore: { type: "number" },
      builderAgent: { type: "string" },
      criticAgent: { type: "string" },
      writeFiles: { type: "boolean" },
      criteria: { type: "array", items: { type: "string" } },
      requiredVisualStates: { type: "array", items: { type: "string" } },
      visualStatesReviewed: { type: "array", items: { type: "string" } },
      artDirectionCritique: { type: "string" },
      metrics: {
        type: "object",
        additionalProperties: { type: ["number", "boolean", "string"] },
      },
      issues: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            iteration: { type: "number" },
            severity: { type: "string", enum: ["critical", "high", "medium", "low"] },
            category: { type: "string" },
            surface: { type: "string" },
            target: { type: "string" },
            symptom: { type: "string" },
            evidence: { type: "string" },
            status: { type: "string", enum: ["open", "fixed", "regressed"] },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  de_design_loop: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["init", "record", "status"] },
      projectName: { type: "string" },
      runId: { type: "string" },
      loopDir: { type: "string" },
      maxIterations: { type: "number", minimum: 1, maximum: 3 },
      minScore: { type: "number" },
      builderAgent: { type: "string" },
      criticAgent: { type: "string" },
      writeFiles: { type: "boolean" },
      criteria: { type: "array", items: { type: "string" } },
      requiredVisualStates: { type: "array", items: { type: "string" } },
      visualStatesReviewed: { type: "array", items: { type: "string" } },
      artDirectionCritique: { type: "string" },
      metrics: {
        type: "object",
        additionalProperties: { type: ["number", "boolean", "string"] },
      },
      issues: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            iteration: { type: "number" },
            severity: { type: "string", enum: ["critical", "high", "medium", "low"] },
            category: { type: "string" },
            surface: { type: "string" },
            target: { type: "string" },
            symptom: { type: "string" },
            evidence: { type: "string" },
            status: { type: "string", enum: ["open", "fixed", "regressed"] },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
  cowok_discover: {
    type: "object",
    properties: {
      query: { type: "string" },
      phase: { type: "string" },
      kind: { type: "string", enum: ["all", "skill", "lesson", "agent", "catalog", "reference"] },
      limit: { type: "number", minimum: 1, maximum: 100 },
    },
    additionalProperties: false,
  },
  cowok_submit_feedback: {
    type: "object",
    required: ["category", "title", "description"],
    properties: {
      category: { type: "string", enum: FEEDBACK_CATEGORIES },
      title: { type: "string", minLength: 3, maxLength: 160 },
      description: { type: "string", minLength: 5, maxLength: 4000 },
      email: { type: "string" },
      channel: { type: "string", enum: FEEDBACK_CHANNELS },
      locale: { type: "string" },
      recentErrorCodes: { type: "array", items: { type: "string" } },
      activeSkills: { type: "array", items: { type: "string" } },
    },
    additionalProperties: false,
  },
  "de-deliverable-capsule": {
    type: "object",
    required: ["action"],
    properties: {
      action: { type: "string", enum: ["create", "list", "get", "bind_html"] },
      kind: { type: "string", enum: ["app", "website", "deck"] },
      slug: { type: "string" },
      capsuleId: { type: "string" },
      title: { type: "string" },
      audience: { type: "string" },
      goal: { type: "string" },
      projectId: { type: "string" },
      sessionId: { type: "string" },
      deckId: { type: ["string", "null"] },
      htmlRelpath: { type: "string" },
      blueprintSpecRev: { type: "number" },
      sourceAttachmentIds: { type: "array", items: { type: "string" } },
      includeDataContract: { type: "boolean" },
      hasCharts: { type: "boolean" },
      inheritedBrandSha256: { type: "string" },
      expectedRevision: { type: "number" },
      overwrite: { type: "boolean" },
    },
    additionalProperties: false,
  },
  "de-promote-pattern": {
    type: "object",
    required: ["action", "patternSlug"],
    properties: {
      action: { type: "string", enum: ["collect", "promote", "demote"] },
      patternSlug: { type: "string" },
      title: { type: "string" },
      kindCategory: { type: "string", enum: ["ux_pattern", "component", "fx_recipe", "layout_grammar"] },
      appliesTo: {
        oneOf: [
          { type: "string", enum: ["all", "app", "website", "deck", "capsule"] },
          { type: "array", minItems: 1, items: { type: "string", enum: ["app", "website", "deck"] } },
        ],
      },
      scopeType: { type: "string", enum: ["capsule", "kind", "project"] },
      specExcerpt: { type: "string" },
      sourceCapsuleSlug: { type: "string" },
      sourceCapsuleId: { type: "string" },
      enforcement: { type: "string", enum: ["reference", "promoted"] },
      status: { type: "string" },
      targetEnforcement: { type: "string", enum: ["reference", "remove"] },
    },
    additionalProperties: false,
  },
  "de-chart-scaffold": {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      subtitle: { type: "string" },
      unit: { type: "string" },
      kind: { type: "string", enum: ["bar", "comparison", "telemetry"] },
      chartType: { type: "string", enum: ["bar", "comparison", "telemetry"] },
      viewMode: { type: "string", enum: ["overview", "matrix"] },
      spotlightId: { type: ["string", "null"] },
      ariaLabel: { type: "string" },
      outputPath: { type: "string" },
      items: {
        type: "array",
        items: {
          oneOf: [
            { type: "number" },
            {
              type: "object",
              required: ["value"],
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                value: { type: "number" },
                target: { type: ["number", "null"] },
                unit: { type: "string" },
                note: { type: "string" },
                spotlight: { type: "boolean" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
      series: {
        type: "array",
        items: {
          oneOf: [
            { type: "number" },
            {
              type: "object",
              required: ["value"],
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                value: { type: "number" },
                target: { type: ["number", "null"] },
                unit: { type: "string" },
                note: { type: "string" },
                spotlight: { type: "boolean" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
    },
    additionalProperties: false,
  },
  "de-diagram-scaffold": {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      ariaLabel: { type: "string" },
      kind: { type: "string", enum: ["architecture", "flow", "optical-cross-section"] },
      direction: { type: "string", enum: ["LR", "TB"] },
      outputPath: { type: "string" },
      nodes: {
        type: "array",
        items: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string" },
            label: { type: "string" },
            sublabel: { type: "string" },
            lane: { type: "string" },
            highlight: { type: "boolean" },
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          additionalProperties: false,
        },
      },
      edges: {
        type: "array",
        items: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: { type: "string" },
            to: { type: "string" },
            label: { type: "string" },
            dashed: { type: "boolean" },
            highlight: { type: "boolean" },
          },
          additionalProperties: false,
        },
      },
      legend: {
        type: "array",
        items: {
          oneOf: [
            { type: "string" },
            {
              type: "object",
              required: ["label"],
              properties: {
                label: { type: "string" },
                tone: { type: "string" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
      captions: {
        type: "array",
        items: {
          oneOf: [
            { type: "string" },
            {
              type: "object",
              required: ["label"],
              properties: {
                label: { type: "string" },
                tone: { type: "string" },
              },
              additionalProperties: false,
            },
          ],
        },
      },
    },
    additionalProperties: false,
  },
  "de-design-system-audit": {
    type: "object",
    required: ["slug"],
    properties: {
      slug: { type: "string", minLength: 1 },
      html: { type: "string" },
      htmlPath: { type: "string" },
    },
    additionalProperties: false,
  },
};

function matchesSchemaType(value, expectedType) {
  if (expectedType === "null") return value === null;
  if (expectedType === "array") return Array.isArray(value);
  if (expectedType === "object") return isPlainObject(value);
  if (expectedType === "number") return typeof value === "number" && Number.isFinite(value);
  if (expectedType === "integer") return typeof value === "number" && Number.isInteger(value);
  if (expectedType === "string") return typeof value === "string";
  if (expectedType === "boolean") return typeof value === "boolean";
  return false;
}

function validateAgainstSchema(value, schema, fieldPath = "arguments") {
  if (!schema || typeof schema !== "object") return;

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    const errors = [];
    for (const sub of schema.oneOf) {
      try {
        validateAgainstSchema(value, sub, fieldPath);
        return;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    throw new PathJailError("INVALID_PARAMS", `${fieldPath} failed oneOf validation: ${errors.join("; ")}`);
  }

  if (schema.type !== undefined) {
    const allowedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowedTypes.some((t) => matchesSchemaType(value, t))) {
      throw new PathJailError(
        "INVALID_PARAMS",
        `${fieldPath} must be of type ${allowedTypes.join(" | ")}`
      );
    }
  }

  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `${fieldPath} must be one of [${schema.enum.join(", ")}], got '${String(value)}'`
    );
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} length must be >= ${schema.minLength}`);
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} length must be <= ${schema.maxLength}`);
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} must be >= ${schema.minimum}`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} must be <= ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} must contain at least ${schema.minItems} item(s)`);
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      throw new PathJailError("INVALID_PARAMS", `${fieldPath} must contain at most ${schema.maxItems} item(s)`);
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        validateAgainstSchema(value[i], schema.items, `${fieldPath}[${i}]`);
      }
    }
  }

  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (!Object.hasOwn(value, reqKey) || value[reqKey] === undefined) {
          throw new PathJailError("INVALID_PARAMS", `Missing required parameter '${fieldPath}.${reqKey}'`);
        }
      }
    }
    const props = isPlainObject(schema.properties) ? schema.properties : null;
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!props || !Object.hasOwn(props, key)) {
          throw new PathJailError("INVALID_PARAMS", `Unexpected parameter '${fieldPath}.${key}' (additionalProperties: false)`);
        }
      }
    } else if (isPlainObject(schema.additionalProperties)) {
      for (const key of Object.keys(value)) {
        if (!props || !Object.hasOwn(props, key)) {
          validateAgainstSchema(value[key], schema.additionalProperties, `${fieldPath}.${key}`);
        }
      }
    }
    if (props) {
      for (const [key, propSchema] of Object.entries(props)) {
        if (Object.hasOwn(value, key) && value[key] !== undefined) {
          validateAgainstSchema(value[key], propSchema, `${fieldPath}.${key}`);
        }
      }
    }
  }
}

export function listResourceDefinitions(ctx = {}) {
  const resources = [];
  const discovery = loadDiscoveryCatalog(BUNDLE_ROOT);
  for (const item of discovery) {
    const mimeType = item.kind === "catalog" ? "application/json" : "text/markdown";
    resources.push({
      uri: item.uri,
      name: item.title || item.slug,
      description: item.description || item.slug,
      mimeType,
    });
  }

  const rootDir = ctx.rootDir ?? process.env.DESIGN_CRAFT_ROOT ?? process.cwd();
  if (rootDir) {
    const cowokDir = path.join(rootDir, ".cowok-design");
    const specsDir = path.join(cowokDir, "specs");
    if (lstatIfExists(cowokDir, ".cowok-design") && lstatIfExists(specsDir, ".cowok-design/specs")) {
      for (const entry of fs.readdirSync(specsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.isSymbolicLink()) {
          throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in .cowok-design/specs/: '${entry.name}'`);
        }
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        const file = entry.name;
        resources.push({
          uri: `cowok://projects/current/specs/${file}`,
          name: file,
          description: `Project Living Spec: ${file}`,
          mimeType: "text/markdown",
        });
      }
    }
    const deliverablesDir = path.join(cowokDir, "deliverables");
    if (lstatIfExists(cowokDir, ".cowok-design") && lstatIfExists(deliverablesDir, ".cowok-design/deliverables")) {
      for (const kindEntry of fs.readdirSync(deliverablesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (kindEntry.isSymbolicLink()) {
          throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in .cowok-design/deliverables/: '${kindEntry.name}'`);
        }
        if (!kindEntry.isDirectory()) continue;
        const kindPath = path.join(deliverablesDir, kindEntry.name);
        for (const slugEntry of fs.readdirSync(kindPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
          if (slugEntry.isSymbolicLink()) {
            throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in .cowok-design/deliverables/${kindEntry.name}/: '${slugEntry.name}'`);
          }
          if (!slugEntry.isDirectory()) continue;
          const slugPath = path.join(kindPath, slugEntry.name);
          for (const fileEntry of fs.readdirSync(slugPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (fileEntry.isSymbolicLink()) {
              throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in capsule ${kindEntry.name}/${slugEntry.name}: '${fileEntry.name}'`);
            }
            if (!fileEntry.isFile() || !fileEntry.name.endsWith(".md")) continue;
            resources.push({
              uri: `cowok://projects/current/deliverables/${kindEntry.name}/${slugEntry.name}/${fileEntry.name}`,
              name: `${kindEntry.name}/${slugEntry.name}/${fileEntry.name}`,
              description: `Deliverable Capsule Spec (${kindEntry.name}/${slugEntry.name}): ${fileEntry.name}`,
              mimeType: "text/markdown",
            });
          }
        }
      }
    }
  }
  return resources;
}

function readBundleResourceJailed(relPath, uri, label) {
  try {
    return readJailedFile(BUNDLE_ROOT, relPath);
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    if (err && err.code === "ENOENT") {
      throw new PathJailError("RESOURCE_NOT_FOUND", `${label} resource not found: '${uri}'`);
    }
    throw err;
  }
}

export function readResourceByUri(rawUri, ctx = {}) {
  if (typeof rawUri !== "string" || rawUri.trim().length === 0) {
    throw new PathJailError("INVALID_PARAMS", "resources/read requires a non-empty string params.uri");
  }
  const uri = assertNoShellInjection(rawUri.trim(), "uri");
  if (uri.includes("..") || uri.includes("\\")) {
    throw new PathJailError("TRAVERSAL_BLOCKED", `Unsafe resource URI '${uri}'`);
  }

  const rootDir = ctx.rootDir ?? process.env.DESIGN_CRAFT_ROOT ?? process.cwd();
  const transport = ctx.transport ?? "direct-import";
  let text = "";
  let mimeType = "text/markdown";
  let kind = "unknown";
  let slug = "";

  const skillMatch = uri.match(/^cowok:\/\/(?:design-craft\/)?skills\/([a-z0-9-]+)$/);
  const lessonMatch = uri.match(/^cowok:\/\/design-craft\/lessons\/([a-z0-9-]+(?:\.md)?)$/);
  const agentMatch = uri.match(/^cowok:\/\/design-craft\/agents\/([a-z0-9-]+(?:\.md)?)$/);
  const catalogMatch = uri.match(/^cowok:\/\/design-craft\/catalogs\/([a-z0-9.-]+)$/);
  const dsCatalogMatch = uri.match(/^cowok:\/\/design-craft\/catalogs\/design-systems(?:\/([a-z0-9-]+))?$/);
  const refMatch = uri.match(/^cowok:\/\/design-craft\/references\/landing-motion-recipes\/([a-z0-9-]+(?:\.md)?)$/);
  const specMatch = uri.match(/^cowok:\/\/projects\/([a-zA-Z0-9._-]+)\/specs\/([a-zA-Z0-9._-]+\.md)$/);
  const deliverableSpecMatch = uri.match(
    /^cowok:\/\/projects\/([a-zA-Z0-9._-]+)\/deliverables\/(app|website|deck)\/([a-z0-9-]+)\/([a-zA-Z0-9._-]+\.md)$/
  );

  if (skillMatch) {
    slug = skillMatch[1];
    kind = "skill";
    text = readBundleResourceJailed(`skills/${slug}/SKILL.md`, uri, "Skill");
  } else if (lessonMatch) {
    const rawSlug = lessonMatch[1].replace(/\.md$/, "");
    kind = "lesson";
    const index = loadLessonsIndex(BUNDLE_ROOT);
    const matched = (index.lessons ?? []).find(
      (l) => l.slug === rawSlug || l.id === rawSlug || l.file === `${rawSlug}.md`
    );
    const fileName = matched ? matched.file : `${rawSlug}.md`;
    slug = matched ? matched.slug : rawSlug;
    text = readBundleResourceJailed(`lessons/${fileName}`, uri, "Lesson");
  } else if (agentMatch) {
    slug = agentMatch[1].replace(/\.md$/, "");
    kind = "agent";
    text = readBundleResourceJailed(`agents/${slug}.md`, uri, "Agent");
  } else if (dsCatalogMatch) {
    const subSlug = dsCatalogMatch[1];
    if (subSlug) {
      slug = `design-systems/${subSlug}`;
      kind = "catalog";
      mimeType = "text/markdown";
      text = readBundleResourceJailed(`catalogs/design-systems/md/${subSlug}.md`, uri, "DesignSystem");
    } else {
      slug = "design-systems";
      kind = "catalog";
      mimeType = "application/json";
      text = readBundleResourceJailed("catalogs/design-systems/index.json", uri, "DesignSystemIndex");
    }
  } else if (catalogMatch) {
    const rawName = catalogMatch[1].replace(/\.(?:json|md)$/i, "");
    slug = rawName;
    kind = "catalog";
    if (rawName === "motion-standard-core") {
      mimeType = "text/markdown";
      text = readBundleResourceJailed("catalogs/motion-standard-core.md", uri, "Catalog");
    } else {
      mimeType = "application/json";
      text = readBundleResourceJailed(`catalogs/${rawName}.json`, uri, "Catalog");
    }
  } else if (refMatch) {
    slug = refMatch[1].replace(/\.md$/, "");
    kind = "reference";
    text = readBundleResourceJailed(`references/landing-motion-recipes/${slug}.md`, uri, "Reference");
  } else if (deliverableSpecMatch) {
    const [, , dKind, dSlug, dFile] = deliverableSpecMatch;
    slug = `${dKind}/${dSlug}/${dFile}`;
    kind = "deliverable_spec";
    const relSpecPath = `.cowok-design/deliverables/${dKind}/${dSlug}/${dFile}`;
    if (!rootDir) {
      throw new PathJailError("RESOURCE_NOT_FOUND", `Deliverable spec resource not found: '${uri}'`);
    }
    try {
      text = readJailedFile(rootDir, relSpecPath);
    } catch (err) {
      if (err instanceof PathJailError) throw err;
      if (err && err.code === "ENOENT") {
        throw new PathJailError("RESOURCE_NOT_FOUND", `Deliverable spec resource not found: '${uri}'`);
      }
      throw err;
    }
  } else if (specMatch) {
    slug = specMatch[2];
    kind = "spec";
    const SPEC_ALIAS_FALLBACK = {
      "PROJECT_CONTEXT.md": "01_PRODUCT_BRIEF.md",
      "01_PRODUCT_BRIEF.md": "PROJECT_CONTEXT.md",
      "BRAND_IDENTITY.md": "02_BRAND_IDENTITY.md",
      "02_BRAND_IDENTITY.md": "BRAND_IDENTITY.md",
      "DESIGN_TOKENS.md": "04_DESIGN_TOKENS.md",
      "04_DESIGN_TOKENS.md": "DESIGN_TOKENS.md",
      "PATTERN_LIBRARY.md": "07_COMPONENT_REGISTRY.md",
      "07_COMPONENT_REGISTRY.md": "PATTERN_LIBRARY.md",
    };
    if (!rootDir) {
      throw new PathJailError("RESOURCE_NOT_FOUND", `Project spec resource not found: '${uri}'`);
    }
    const candidates = [`.cowok-design/specs/${slug}`];
    if (SPEC_ALIAS_FALLBACK[slug]) {
      candidates.push(`.cowok-design/specs/${SPEC_ALIAS_FALLBACK[slug]}`);
    }
    let loaded = false;
    for (const relSpecPath of candidates) {
      try {
        text = readJailedFile(rootDir, relSpecPath);
        loaded = true;
        break;
      } catch (err) {
        if (err instanceof PathJailError) throw err;
        if (!err || err.code !== "ENOENT") throw err;
      }
    }
    if (!loaded) {
      throw new PathJailError("RESOURCE_NOT_FOUND", `Project spec resource not found: '${uri}'`);
    }
  } else {
    throw new PathJailError("INVALID_PARAMS", `Unsupported or invalid resource URI '${uri}'`);
  }

  try {
    appendSessionResourceEvent(rootDir, {
      uri,
      kind,
      slug,
      transport,
      waveId: ctx.waveId ?? null,
      agentRole: ctx.agentRole ?? null,
      runId: ctx.runId ?? null,
    });
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    // Non-fatal if rootDir is read-only or framework source root.
  }

  return {
    contents: [
      {
        uri,
        mimeType,
        text,
      },
    ],
  };
}

export function listPromptDefinitions() {
  return Object.values(WAVE_DEFINITIONS).map((def) => ({
    name: def.wave,
    description: def.title,
    arguments: [
      {
        name: "projectDir",
        description: "Optional project workspace directory containing .cowok-design/",
        required: false,
      },
    ],
  }));
}

export function getWavePrompt(name, args = {}, ctx = {}) {
  const waveName = String(name ?? "").trim();
  if (!Object.hasOwn(WAVE_DEFINITIONS, waveName)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unknown prompt '${waveName}'. Valid prompts: ${Object.keys(WAVE_DEFINITIONS).join(", ")}`
    );
  }
  const rootDir = ctx.rootDir ?? process.env.DESIGN_CRAFT_ROOT ?? process.cwd();
  const projectDir =
    typeof args?.projectDir === "string" && args.projectDir.trim()
      ? args.projectDir.trim()
      : rootDir;
  const bundle = buildWaveOrchestrationBundle({
    wave: waveName,
    projectDir,
    bundleRoot: BUNDLE_ROOT,
    rootDir,
  });
  const text = renderWaveOrchestrationMarkdown(bundle);
  return {
    description: bundle.title,
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text,
        },
      },
    ],
  };
}

export function listToolDefinitions() {
  return Object.keys(ALL_TOOLS).map((name) => {
    const inputSchema = TOOL_INPUT_SCHEMAS[name];
    if (!inputSchema) {
      throw new Error(`Missing explicit inputSchema for MCP tool '${name}'`);
    }
    return {
      name,
      description: TOOL_DESCRIPTIONS[name] ?? name,
      inputSchema,
    };
  });
}

export function executeMcpTool(toolName, args = {}, ctx = {}) {
  if (typeof toolName !== "string" || !Object.hasOwn(ALL_TOOLS, toolName)) {
    throw new PathJailError("UNKNOWN_TOOL", `Unknown tool '${String(toolName)}'`);
  }
  if (!isPlainObject(args)) {
    throw new PathJailError("INVALID_PARAMS", "Tool arguments must be a plain JSON object");
  }
  const schema = TOOL_INPUT_SCHEMAS[toolName];
  if (schema) {
    validateAgainstSchema(args, schema, "arguments");
  }
  const handler = ALL_TOOLS[toolName];
  const rootDir = ctx.rootDir ?? process.env.DESIGN_CRAFT_ROOT ?? process.cwd();
  const env = ctx.env ?? process.env;
  const transport = ctx.transport ?? "direct-import";
  const waveId = ctx.waveId ?? env?.DESIGN_CRAFT_WAVE_ID ?? null;
  const agentRole = ctx.agentRole ?? env?.DESIGN_CRAFT_AGENT_ROLE ?? null;
  const surface =
    ctx.surface ??
    (typeof args.surface === "string" ? args.surface : null) ??
    (typeof args.requireSurfaceWaveReceipts?.surface === "string" ? args.requireSurfaceWaveReceipts.surface : null) ??
    env?.DESIGN_CRAFT_SURFACE ??
    null;
  const runId = ctx.runId ?? env?.DESIGN_CRAFT_RUN_ID ?? null;

  const result = handler(args, {
    rootDir,
    env,
    transport,
    waveId,
    agentRole,
    surface,
    targetSha256: ctx.targetSha256 ?? null,
    runId,
  });

  if (toolName !== "de-lock-spine" && toolName !== "de-emit-make-it-yours") {
    try {
      let targetSha256 = ctx.targetSha256 ?? null;
      if (!targetSha256) {
        if (typeof result?.patchedHtml === "string") {
          targetSha256 = computeFileSha256(result.patchedHtml);
        } else if (typeof result?.html === "string") {
          targetSha256 = computeFileSha256(result.html);
        } else if (typeof args?.html === "string") {
          targetSha256 = computeFileSha256(args.html);
        } else if (typeof args?.filePath === "string" && rootDir) {
          try {
            targetSha256 = computeFileSha256(readJailedFile(rootDir, args.filePath));
          } catch (err) {
            if (err instanceof PathJailError) throw err;
            if (!err || err.code !== "ENOENT") throw err;
          }
        }
      }
      appendSessionReceipt(rootDir, {
        tool: toolName,
        transport,
        waveId,
        agentRole,
        surface,
        targetSha256,
        runId,
      });
    } catch (err) {
      if (err instanceof PathJailError) throw err;
      // Best-effort session receipt tracking without breaking read-only calls.
    }
  }
  return result;
}

export function handleJsonRpcRequest(request, ctx = {}) {
  if (!isPlainObject(request)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request: expected a JSON object" },
    };
  }
  const id = Object.hasOwn(request, "id") ? request.id : null;
  const { method } = request;
  if (typeof method !== "string" || method.length === 0) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Invalid Request: method must be a non-empty string" },
    };
  }
  if (request.params !== undefined && !isPlainObject(request.params)) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32602, message: "Invalid params: expected a non-null JSON object" },
    };
  }
  const params = request.params ?? {};
  const meta = isPlainObject(params._meta) ? params._meta : {};
  const mcpCtx = {
    ...ctx,
    transport: ctx.transport ?? "mcp-stdio",
    waveId: ctx.waveId ?? meta.waveId ?? null,
    agentRole: ctx.agentRole ?? meta.agentRole ?? null,
    surface: ctx.surface ?? meta.surface ?? null,
    targetSha256: ctx.targetSha256 ?? meta.targetSha256 ?? null,
    runId: ctx.runId ?? meta.runId ?? null,
  };

  if (method === "notifications/initialized") {
    return null;
  }
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {
          tools: {},
          resources: {},
          prompts: {},
        },
        serverInfo: SERVER_INFO,
      },
    };
  }
  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: listToolDefinitions() } };
  }
  if (method === "resources/list") {
    return { jsonrpc: "2.0", id, result: { resources: listResourceDefinitions(mcpCtx) } };
  }
  if (method === "resources/read") {
    if (typeof params.uri !== "string" || params.uri.trim().length === 0) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: params.uri must be a non-empty string" },
      };
    }
    try {
      const readRes = readResourceByUri(params.uri, mcpCtx);
      return { jsonrpc: "2.0", id, result: readRes };
    } catch (err) {
      const code = err instanceof PathJailError && err.code === "RESOURCE_NOT_FOUND" ? -32002 : -32602;
      return {
        jsonrpc: "2.0",
        id,
        error: { code, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  if (method === "prompts/list") {
    return { jsonrpc: "2.0", id, result: { prompts: listPromptDefinitions() } };
  }
  if (method === "prompts/get") {
    if (typeof params.name !== "string" || params.name.trim().length === 0) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: params.name must be a non-empty string" },
      };
    }
    if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: params.arguments must be a JSON object" },
      };
    }
    try {
      const promptRes = getWavePrompt(params.name, params.arguments ?? {}, mcpCtx);
      return { jsonrpc: "2.0", id, result: promptRes };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: err instanceof Error ? err.message : String(err) },
      };
    }
  }
  if (method === "tools/call") {
    if (typeof params.name !== "string" || params.name.trim().length === 0) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: params.name must be a non-empty string" },
      };
    }
    if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: params.arguments must be a JSON object" },
      };
    }
    try {
      const result = executeMcpTool(params.name, params.arguments ?? {}, mcpCtx);
      const isToolError = Boolean(result && result.ok === false && result.errorCode);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: isToolError,
        },
      };
    } catch (err) {
      const code = err instanceof PathJailError ? err.code : "TOOL_EXECUTION_ERROR";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: code, message: err.message }) }],
          isError: true,
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function dispatchLine(line, ctx, outStream) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let response;
  try {
    const parsed = JSON.parse(trimmed);
    response = handleJsonRpcRequest(parsed, ctx);
  } catch (err) {
    response = {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` },
    };
  }
  if (response !== null) {
    outStream.write(`${JSON.stringify(response)}\n`);
  }
}

export function startStdioServer(ctx = {}) {
  const inStream = ctx.stdin ?? process.stdin;
  const outStream = ctx.stdout ?? process.stdout;
  const maxBytes = ctx.maxLineBytes ?? MAX_LINE_BYTES;
  let chunks = [];
  let bufferedBytes = 0;
  let discarding = false;

  const emitOverflow = () => {
    const errResp = {
      jsonrpc: "2.0",
      id: null,
      error: {
        code: -32600,
        message: `Invalid Request: line exceeds maximum size of ${maxBytes} bytes`,
      },
    };
    outStream.write(`${JSON.stringify(errResp)}\n`);
  };

  inStream.on("data", (rawChunk) => {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), "utf8");
    let offset = 0;
    while (offset < chunk.length) {
      const nlIdx = chunk.indexOf(0x0a, offset);
      if (nlIdx !== -1) {
        const segment = chunk.subarray(offset, nlIdx);
        offset = nlIdx + 1;
        if (discarding) {
          discarding = false;
          chunks = [];
          bufferedBytes = 0;
          continue;
        }
        if (bufferedBytes + segment.length > maxBytes) {
          chunks = [];
          bufferedBytes = 0;
          emitOverflow();
          continue;
        }
        chunks.push(segment);
        const line = Buffer.concat(chunks).toString("utf8");
        chunks = [];
        bufferedBytes = 0;
        dispatchLine(line, ctx, outStream);
      } else {
        const segment = chunk.subarray(offset);
        offset = chunk.length;
        if (discarding) continue;
        if (bufferedBytes + segment.length > maxBytes) {
          chunks = [];
          bufferedBytes = 0;
          discarding = true;
          emitOverflow();
          continue;
        }
        chunks.push(segment);
        bufferedBytes += segment.length;
      }
    }
  });

  inStream.on("end", () => {
    if (!discarding && bufferedBytes > 0) {
      const line = Buffer.concat(chunks).toString("utf8");
      dispatchLine(line, ctx, outStream);
    }
    chunks = [];
    bufferedBytes = 0;
    discarding = false;
  });
}

function isDirectInvocation() {
  if (!process.argv[1]) return false;
  try {
    const argvUrl = pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href;
    const selfUrl = pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
    return argvUrl === selfUrl;
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  startStdioServer();
}
