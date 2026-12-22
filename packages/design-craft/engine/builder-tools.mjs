import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  PathJailError,
  assertNoNetworkEgress,
  assertNoShellInjection,
  assertSafePath,
  readJailedFile,
  writeJailedFile,
} from "./path-jail.mjs";
import {
  deDesignLoop,
  deServePreviewDescriptor,
  detect3dAndRuntime,
  initDesignLoop,
  prepMediaManifest,
  recordDesignLoopIteration,
  servePreview,
} from "./live-verify.mjs";

const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_ROOT = path.resolve(ENGINE_DIR, "..");
const THEME_MODE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ENTRY_MODES = [
  "GREENFIELD",
  "ADD_FEATURE",
  "REVAMP",
  "MICRO_POLISH",
  "DECK_FROM_APP",
  "NEW_DELIVERABLE",
  "UPDATE_ACTIVE_DELIVERABLE",
  "PROMOTE_TO_PROJECT_T1",
];
const DELIVERABLE_KINDS = ["app", "website", "deck"];
const CAPSULE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PATTERN_APPLIES_TO_SINGLE = new Set(["all", "app", "website", "deck", "capsule"]);
const PATTERN_APPLIES_TO_MULTI = new Set(["app", "website", "deck"]);
const PATTERN_KIND_CATEGORIES = new Set(["ux_pattern", "component", "fx_recipe", "layout_grammar"]);
const PATTERN_SCOPE_TYPES = new Set(["capsule", "kind", "project"]);

function loadBundleJson(relPath) {
  const fullPath = path.join(BUNDLE_ROOT, relPath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

export function resolveHostUpgrade(toolName, env = process.env) {
  const manifest = loadBundleJson("plugin.json");
  const upgradeMap = manifest.capabilities?.hostUpgradeMap ?? {};
  const nativeEnabled = env?.COWOK_DESIGN_NATIVE === "1";
  if (nativeEnabled && upgradeMap[toolName]) {
    return {
      mode: "native",
      host: "cowok-design",
      toolName,
      target: upgradeMap[toolName],
    };
  }
  return {
    mode: "portable",
    host: "standalone",
    toolName,
    target: `design-craft::portable::${toolName}`,
  };
}

function normalizeDeliverableKind(raw, strict = false) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    if (strict) {
      throw new PathJailError("INVALID_DELIVERABLE_KIND", "Deliverable kind must be one of: app, website, deck");
    }
    return null;
  }
  const clean = String(raw).trim().toLowerCase();
  if (["app", "fe-app", "app-fe-ui", "app-fe-be", "web-app", "webapp"].includes(clean)) return "app";
  if (["website", "web", "marketing", "landing"].includes(clean)) return "website";
  if (["deck", "presentation", "slide-deck", "presentation-16-9", "slides"].includes(clean)) return "deck";
  if (strict) {
    throw new PathJailError(
      "INVALID_DELIVERABLE_KIND",
      `Unsupported deliverable kind '${String(raw)}'. Allowed: ${DELIVERABLE_KINDS.join(", ")}`
    );
  }
  return null;
}

function inferDeliverableKind(input, prompt) {
  if (input.deliverableKind !== undefined && input.deliverableKind !== null && String(input.deliverableKind).trim() !== "") {
    return normalizeDeliverableKind(input.deliverableKind, true);
  }
  if (input.kind !== undefined && input.kind !== null && String(input.kind).trim() !== "") {
    return normalizeDeliverableKind(input.kind, true);
  }
  const chip = String(input.intentChip ?? "").toLowerCase();
  if (chip) {
    if (/(deck|presentation|slide)/.test(chip)) return "deck";
    if (/(website|landing|marketing|\bweb\b)/.test(chip)) return "website";
    if (/\bapp\b/.test(chip)) return "app";
  }
  if (input.outputTrack === "presentation-16-9") return "deck";
  if (/\b(deck|slide|slides|pitch|keynote|presentation|16:9|board review|thuyết trình)\b/i.test(prompt)) {
    return "deck";
  }
  if (/\b(website|landing page|marketing site|marketing page|homepage|trang giới thiệu|trang web)\b/i.test(prompt)) {
    return "website";
  }
  if (/\b(web app|saas|dashboard|application|portal|ứng dụng)\b/i.test(prompt)) {
    return "app";
  }
  return null;
}

function extractDocumentAttachments(rawAttachments) {
  const list = Array.isArray(rawAttachments) ? rawAttachments : [];
  const docs = [];
  for (const item of list) {
    const name =
      typeof item === "string"
        ? item
        : String(item?.name ?? item?.fileName ?? item?.path ?? "");
    const ext = typeof item === "object" && item?.ext ? String(item.ext).toLowerCase() : "";
    const mime = typeof item === "object" && item?.mimeType ? String(item.mimeType).toLowerCase() : "";
    const isDoc =
      /\.(docx|pdf|csv|md)$/i.test(name) ||
      /^\.?(docx|pdf|csv|md)$/i.test(ext) ||
      mime.includes("wordprocessingml") ||
      mime.includes("pdf") ||
      mime.includes("csv") ||
      mime.includes("markdown");
    if (isDoc) {
      docs.push(name || ext || mime);
    }
  }
  return { hasDocument: docs.length > 0, documents: docs };
}

function classifyEntryMode(input) {
  if (input.entryMode !== undefined && input.entryMode !== null && String(input.entryMode).trim() !== "") {
    if (typeof input.entryMode !== "string" || !ENTRY_MODES.includes(input.entryMode)) {
      throw new PathJailError(
        "INVALID_ENTRY_MODE",
        `Unknown entryMode '${String(input.entryMode)}'. Allowed: ${ENTRY_MODES.join(", ")}`
      );
    }
    return input.entryMode;
  }
  const prompt = String(input.promptText ?? input.prompt ?? "").toLowerCase();
  if (/\b(tweak|padding|spacing|typo|nudge|micro|rename|color tweak|align|polish button)\b/.test(prompt)) {
    return "MICRO_POLISH";
  }
  if (input.outputTrack === "presentation-16-9" || /\b(deck|slide|pitch|keynote|16:9)\b/.test(prompt)) {
    return "DECK_FROM_APP";
  }
  if (/\b(revamp|redesign|rebrand|overhaul)\b/.test(prompt)) {
    return "REVAMP";
  }
  if (/\b(add feature|new screen|add tab|extend)\b/.test(prompt)) {
    return "ADD_FEATURE";
  }
  return "GREENFIELD";
}

function routeProfileForMode(entryMode, { brandConfirmed = false } = {}) {
  const skipL2 = entryMode === "NEW_DELIVERABLE" && brandConfirmed;
  const profiles = {
    GREENFIELD: { startPhase: 0, phases: [0, 1, 2, 2.4, 2.5, 3, 4], spawnSubagents: true, maxAgents: 6, gates: ["GATE_1_CONTENT_AND_FLOW", "GATE_2_BRAND_AND_CREATIVE", "GATE_3_APPROVE_V1"], strategy: "multi-agent-progressive" },
    NEW_DELIVERABLE: skipL2
      ? { startPhase: 0, phases: [0, 1, 2.4, 3, 4], spawnSubagents: true, maxAgents: 4, gates: ["GATE_1_CONTENT_AND_FLOW", "GATE_3_APPROVE_V1"], strategy: "new-deliverable-inherit-tier1" }
      : { startPhase: 0, phases: [0, 1, 2, 2.4, 2.5, 3, 4], spawnSubagents: true, maxAgents: 5, gates: ["GATE_1_CONTENT_AND_FLOW", "GATE_2_BRAND_AND_CREATIVE", "GATE_3_APPROVE_V1"], strategy: "new-deliverable-full-brand" },
    UPDATE_ACTIVE_DELIVERABLE: { startPhase: 1, phases: [1, 3, 4], spawnSubagents: true, maxAgents: 2, gates: ["GATE_3_APPROVE_V1"], strategy: "update-active-capsule" },
    PROMOTE_TO_PROJECT_T1: { startPhase: 2, phases: [], spawnSubagents: false, maxAgents: 1, gates: [], strategy: "promote-pattern-tier1" },
    ADD_FEATURE: { startPhase: 1, phases: [1, 2.4, 2.5, 3, 4], spawnSubagents: true, maxAgents: 3, gates: ["GATE_1_CONTENT_AND_FLOW", "GATE_3_APPROVE_V1"], strategy: "multi-agent-incremental" },
    REVAMP: { startPhase: 2, phases: [2, 2.4, 2.5, 3, 4], spawnSubagents: true, maxAgents: 4, gates: ["GATE_2_BRAND_AND_CREATIVE", "GATE_3_APPROVE_V1"], strategy: "multi-agent-revamp" },
    MICRO_POLISH: { startPhase: 3, phases: [3], spawnSubagents: false, maxAgents: 1, gates: [], strategy: "single-agent-fast-path" },
    DECK_FROM_APP: { startPhase: 0, phases: [0, 1, 2, 2.4, 2.5, 3, 4], spawnSubagents: true, maxAgents: 4, gates: ["GATE_1_CONTENT_AND_FLOW", "GATE_2_BRAND_AND_CREATIVE", "GATE_3_APPROVE_V1"], strategy: "multi-agent-deck" },
  };
  return profiles[entryMode];
}

export function dePhaseRouter(input = {}, ctx = {}) {
  const autoPilot = Boolean(input.autoPilot);
  const heritagePackId = input.inheritedHeritagePackId ?? null;
  const autoPilotAllowed = autoPilot && typeof heritagePackId === "string" && heritagePackId.trim().length > 0;
  if (autoPilot && !autoPilotAllowed) {
    throw new PathJailError(
      "AUTO_PILOT_REQUIRES_HERITAGE_PACK",
      "Cannot bypass HITL Phase Gates with --auto-pilot without an explicit inheritedHeritagePackId"
    );
  }

  const prompt = String(input.promptText ?? input.prompt ?? "");
  const brandConfirmed = String(input.projectBrandStatus ?? "").trim().toUpperCase() === "CONFIRMED";
  const activeDeliverable =
    input.activeDeliverable && typeof input.activeDeliverable === "object"
      ? input.activeDeliverable
      : null;
  const activeKind = activeDeliverable?.kind
    ? normalizeDeliverableKind(activeDeliverable.kind, true)
    : null;
  const inferredKind = inferDeliverableKind(input, prompt);
  const attachmentsInfo = extractDocumentAttachments(input.newAttachments);

  const hasExplicitEntryMode =
    input.entryMode !== undefined && input.entryMode !== null && String(input.entryMode).trim() !== "";

  let entryMode;
  let triggerLayer = 0;
  let detectedKind = inferredKind ?? activeKind ?? null;

  if (hasExplicitEntryMode) {
    entryMode = classifyEntryMode(input);
  } else {
    const explicitNewFlag =
      Boolean(input.newDeliverable) ||
      (typeof input.intentChip === "string" && input.intentChip.trim().length > 0);
    const explicitNewPrompt =
      /\b(new deliverable|new deck|new presentation|new website|new app|create (?:a )?new (?:deck|presentation|website|app)|tạo mới|ấn phẩm mới|tạo (?:bài )?(?:presentation|deck|website|app) mới)\b/i.test(
        prompt
      );
    const isMicroPolishPrompt =
      !attachmentsInfo.hasDocument &&
      /\b(tweak|padding|spacing|typo|nudge|micro|rename|color tweak|align|polish button)\b/i.test(prompt);
    const isPromotePrompt =
      /\b(promote|standardize|lock pattern|ghim chuẩn|chuẩn hóa|lưu vào pattern library|promote to project)\b/i.test(
        prompt
      );
    const hasQuote =
      Boolean(input.hasQuote) ||
      (Array.isArray(input.quotedTargets) && input.quotedTargets.length > 0) ||
      /@\[Quote\]/i.test(prompt);
    const explicitUpdateVerb =
      /\b(update|edit|change|modify|add slide|remove slide|fix|revise|sửa|cập nhật|thêm slide|chỉnh)\b/i.test(
        prompt
      );
    const explicitOverwriteDoc =
      /\b(update this|update active|update current|overwrite|replace current|cập nhật vào bài đang mở|ghi đè|sửa bài hiện tại)\b/i.test(
        prompt
      );

    // Layer 1: Explicit new deliverable trigger
    if (explicitNewFlag || explicitNewPrompt) {
      entryMode = "NEW_DELIVERABLE";
      triggerLayer = 1;
      detectedKind = inferredKind ?? activeKind ?? "app";
    } else if (isMicroPolishPrompt) {
      entryMode = "MICRO_POLISH";
      triggerLayer = 0;
    } else if (isPromotePrompt) {
      // Layer 2: Explicit pattern lock / promote to Tier 1
      entryMode = "PROMOTE_TO_PROJECT_T1";
      triggerLayer = 2;
    } else if (
      activeDeliverable &&
      (hasQuote ||
        (explicitUpdateVerb && !attachmentsInfo.hasDocument && (!inferredKind || inferredKind === activeKind)) ||
        (attachmentsInfo.hasDocument && explicitOverwriteDoc))
    ) {
      // Layer 2: Quote / edit on active deliverable
      entryMode = "UPDATE_ACTIVE_DELIVERABLE";
      triggerLayer = 2;
      detectedKind = activeKind ?? inferredKind;
    } else if (activeDeliverable && attachmentsInfo.hasDocument) {
      const targetKind = inferredKind ?? activeKind;
      detectedKind = targetKind;
      if (targetKind === activeKind) {
        // Layer 3: Same-kind ambiguity gate
        const skippedPhases = brandConfirmed ? [2] : [];
        return {
          ok: true,
          tool: "de-phase-router",
          status: "clarify_needed",
          triggerLayer: 3,
          mode: "AMBIGUOUS_SAME_KIND",
          entryMode: "AMBIGUOUS_SAME_KIND",
          activeDeliverable,
          detectedKind: targetKind,
          attachments: attachmentsInfo.documents,
          skipL2: brandConfirmed,
          skippedPhases,
          activePhase: 0,
          phasesToRun: [],
          executionStrategy: "hitl-clarify-gate",
          spawnSubagents: false,
          maxAgents: 1,
          estimatedLatencyMs: 2,
          directTool: null,
          pendingHitlGate: "AMBIGUITY_SAME_KIND",
          hitlGates: ["AMBIGUITY_SAME_KIND"],
          autoPilotAllowed: false,
          clarification: {
            reason: "SAME_KIND_ATTACHMENT_AMBIGUITY",
            prompt:
              "A new document attachment arrived while a deliverable of the same kind is active. Choose whether to create a new deliverable, update the active deliverable, or save it as reference only.",
            choices: [
              {
                id: "create_new",
                label: "Create new deliverable (Recommended)",
                recommended: true,
                action: "NEW_DELIVERABLE",
              },
              {
                id: "update_active",
                label: "Update active deliverable",
                recommended: false,
                action: "UPDATE_ACTIVE_DELIVERABLE",
              },
              {
                id: "save_reference",
                label: "Save as reference only",
                recommended: false,
                action: "SAVE_REFERENCE",
              },
            ],
          },
          hostUpgrade: resolveHostUpgrade("de-phase-router", ctx.env),
        };
      }
      // Layer 2: Document attachment for a different deliverable kind
      entryMode = "NEW_DELIVERABLE";
      triggerLayer = 2;
    } else if (
      (activeDeliverable && inferredKind && activeKind && inferredKind !== activeKind) ||
      (brandConfirmed && inferredKind)
    ) {
      // Layer 2: Context-aware different kind w/ confirmed Brand
      entryMode = "NEW_DELIVERABLE";
      triggerLayer = 2;
      detectedKind = inferredKind;
    } else {
      entryMode = classifyEntryMode(input);
      triggerLayer = 0;
    }
  }

  const profile = routeProfileForMode(entryMode, { brandConfirmed });
  const skipL2 = entryMode === "NEW_DELIVERABLE" && brandConfirmed;
  const skippedPhases = skipL2 ? [2] : [];
  const pendingHitlGate = autoPilotAllowed || profile.gates.length === 0 ? "NONE" : profile.gates[0];
  const directTool =
    entryMode === "MICRO_POLISH"
      ? "de-patch-dom"
      : entryMode === "PROMOTE_TO_PROJECT_T1"
        ? "de-promote-pattern"
        : null;

  return {
    ok: true,
    tool: "de-phase-router",
    status: "routed",
    triggerLayer,
    mode: entryMode,
    entryMode,
    detectedKind,
    skipL2,
    skippedPhases,
    ...(entryMode === "UPDATE_ACTIVE_DELIVERABLE" && activeDeliverable
      ? { targetCapsule: activeDeliverable }
      : {}),
    activePhase: profile.startPhase,
    phasesToRun: profile.phases,
    executionStrategy: profile.strategy,
    spawnSubagents: profile.spawnSubagents,
    maxAgents: profile.maxAgents,
    estimatedLatencyMs: entryMode === "MICRO_POLISH" ? 0.4 : 12,
    directTool,
    pendingHitlGate,
    hitlGates: profile.gates,
    autoPilotAllowed,
    hostUpgrade: resolveHostUpgrade("de-phase-router", ctx.env),
  };
}

function normalizeThemeModes(rawModes) {
  if (!Array.isArray(rawModes) || rawModes.length === 0) {
    throw new PathJailError(
      "THEME_MODES_REQUIRED",
      "themeModes must be a non-empty array of user-specified mode ids (e.g. ['warm', 'dim'])"
    );
  }
  const seen = new Set();
  const normalized = [];
  for (const mode of rawModes) {
    const clean = String(mode).trim().toLowerCase();
    if (!THEME_MODE_RE.test(clean)) {
      throw new PathJailError("INVALID_THEME_MODE", `Invalid themeMode '${mode}'`);
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized;
}

export function normalizeOutputTrack(rawTrack) {
  if (rawTrack === "presentation-16-9") return "presentation-16-9";
  if (rawTrack === "app-fe-ui" || rawTrack === "app-fe-be" || rawTrack === undefined || rawTrack === null || rawTrack === "") {
    return "app-fe-ui";
  }
  return "app-fe-ui";
}

export function deIntake(input = {}, ctx = {}) {
  const projectId = assertNoShellInjection(String(input.projectId ?? "untitled-project"), "projectId");
  const outputTrack = normalizeOutputTrack(input.outputTrack);
  const hasThemeModes = input.themeModes !== undefined && input.themeModes !== null;
  const themeModes = hasThemeModes ? normalizeThemeModes(input.themeModes) : [];
  const requiresUserThemeChoice = !hasThemeModes;
  const router = dePhaseRouter({ ...input, outputTrack }, ctx);
  const ingestedFiles = [];
  if (Array.isArray(input.files) && input.files.length > 0) {
    if (!ctx.rootDir) {
      throw new PathJailError("ROOT_REQUIRED", "ctx.rootDir is required when reading files");
    }
    for (const relPath of input.files.slice(0, 12)) {
      const content = readJailedFile(ctx.rootDir, relPath);
      ingestedFiles.push({ path: relPath, bytes: Buffer.byteLength(content, "utf8") });
    }
  }
  const blueprints = loadBundleJson("catalogs/domain-blueprints.json").blueprints ?? [];
  const matchedBlueprint =
    blueprints.find((b) => b.id === input.domainBlueprintId) ??
    blueprints.find((b) => b.defaultTrack === outputTrack) ??
    blueprints[0];
  return {
    tool: "de-intake",
    requiresUserThemeChoice,
    cognitiveState: {
      schemaVersion: "1.0",
      projectId,
      outputTrack,
      entryMode: router.entryMode,
      activePhase: router.activePhase,
      completedPhases: [],
      themeModes,
      requiresUserThemeChoice,
      referenceApps: Array.isArray(input.referenceApps) ? input.referenceApps.slice(0, 5) : [],
      selectedPopularComponents: matchedBlueprint?.recommendedComponents ?? [],
      inheritedHeritagePackId: input.inheritedHeritagePackId ?? null,
      pendingHitlGate: router.pendingHitlGate,
      updatedAt: new Date().toISOString(),
    },
    matchedBlueprintId: matchedBlueprint?.id ?? null,
    ingestedFiles,
    hostUpgrade: resolveHostUpgrade("de-intake", ctx.env),
  };
}

export function deScanSketch(input = {}, ctx = {}) {
  let html = typeof input.html === "string" ? input.html : "";
  if (!html && input.filePath) {
    html = readJailedFile(ctx.rootDir, input.filePath);
  }
  const landmarkTags = ["header", "nav", "main", "aside", "footer"];
  const landmarks = landmarkTags.filter((tag) => new RegExp(`<${tag}\\b`, "i").test(html));
  const ffIds = Array.from(html.matchAll(/data-ff-id=["']([^"']+)["']/g), (m) => m[1]);
  const interactiveCount = (html.match(/<(button|a|input|select|textarea)\b/gi) ?? []).length;
  const requiredStates = ["loading", "empty", "error"];
  const detectedStates = requiredStates.filter((s) => new RegExp(`data-state=["']${s}["']`, "i").test(html));
  const missingStates = requiredStates.filter((s) => !detectedStates.includes(s));
  return {
    tool: "de-scan-sketch",
    landmarks,
    missingLandmarks: ["main"].filter((t) => !landmarks.includes(t)),
    ffIds,
    interactiveCount,
    detectedStates,
    missingStates,
    passed: landmarks.includes("main") && ffIds.length > 0,
    hostUpgrade: resolveHostUpgrade("de-scan-sketch", ctx.env),
  };
}

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function hexToOklch(hex) {
  if (typeof hex !== "string") {
    throw new PathJailError("INVALID_HEX_COLOR", "hex color must be a string");
  }
  const clean = hex.trim().replace(/^#/, "");
  const expanded =
    clean.length === 3
      ? clean.split("").map((ch) => ch + ch).join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new PathJailError("INVALID_HEX_COLOR", `Invalid hex color '${hex}'`);
  }
  const r = srgbChannelToLinear(parseInt(expanded.slice(0, 2), 16) / 255);
  const g = srgbChannelToLinear(parseInt(expanded.slice(2, 4), 16) / 255);
  const b = srgbChannelToLinear(parseInt(expanded.slice(4, 6), 16) / 255);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bOk);
  const rawH = C < 1e-6 ? 0 : ((Math.atan2(bOk, a) * 180) / Math.PI + 360) % 360;
  const Lr = Number(L.toFixed(4));
  const Cr = Number(C.toFixed(4));
  const Hr = Number(rawH.toFixed(2));
  return {
    L: Lr,
    C: Cr,
    H: Hr,
    css: `oklch(${Lr.toFixed(3)} ${Cr.toFixed(3)} ${Hr})`,
  };
}

function hashHueOffset(modeName) {
  let hash = 0;
  for (let i = 0; i < modeName.length; i += 1) {
    hash = (hash * 31 + modeName.charCodeAt(i)) % 360;
  }
  return hash;
}

function buildModePalette(modeName, brandHue, accentChroma, anchors = {}) {
  const lower = modeName.toLowerCase();
  const isDarkLike = anchors.bgAnchor
    ? anchors.bgAnchor.L < 0.45
    : /(dark|dim|night|midnight|noir|slate|obsidian)/.test(lower);
  const isWarmLike = !anchors.bgAnchor && /(warm|sand|sepia|paper|cream|amber|earth)/.test(lower);
  const surfaceHue = anchors.bgAnchor
    ? Number(anchors.bgAnchor.H.toFixed(2))
    : isWarmLike
      ? 72
      : brandHue;
  const surfaceChroma = anchors.bgAnchor
    ? Number(anchors.bgAnchor.C.toFixed(3))
    : isWarmLike
      ? 0.022
      : 0.012;
  const bgL = anchors.bgAnchor
    ? anchors.bgAnchor.L
    : lower === "dim"
      ? 0.24
      : isDarkLike
        ? 0.16
        : isWarmLike
          ? 0.96
          : 0.985;
  const cardL = anchors.bgAnchor
    ? isDarkLike
      ? Math.min(0.95, bgL + 0.05)
      : Math.max(0.05, bgL - 0.03)
    : lower === "dim"
      ? 0.29
      : isDarkLike
        ? 0.21
        : isWarmLike
          ? 0.93
          : 0.96;
  const elevatedL = anchors.bgAnchor
    ? isDarkLike
      ? Math.min(0.98, bgL + 0.09)
      : Math.min(1.0, bgL + 0.015)
    : lower === "dim"
      ? 0.33
      : isDarkLike
        ? 0.25
        : isWarmLike
          ? 0.98
          : 1.0;
  const textL = isDarkLike ? 0.94 : 0.20;
  const secondaryL = isDarkLike ? 0.80 : 0.36;
  const mutedL = isDarkLike ? 0.74 : 0.44;
  const borderL = isDarkLike ? 0.36 : 0.84;

  const anchor = anchors.anchor ?? null;
  const normalizedHue = anchor
    ? Number(anchor.H.toFixed(2))
    : (((brandHue + (isWarmLike ? -12 : isDarkLike ? 6 : hashHueOffset(modeName) % 15)) % 360) + 360) % 360;
  const accentL = anchor ? anchor.L : isDarkLike ? 0.72 : 0.52;
  const resolvedAccentC = anchor ? anchor.C : accentChroma;
  const accentTextL = accentL < 0.62 ? 0.98 : 0.16;

  const tokens = {
    "--bg-workspace": `oklch(${bgL.toFixed(3)} ${surfaceChroma.toFixed(3)} ${surfaceHue})`,
    "--bg-surface": `oklch(${cardL.toFixed(3)} ${(surfaceChroma + 0.004).toFixed(3)} ${surfaceHue})`,
    "--bg-elevated": `oklch(${elevatedL.toFixed(3)} ${(surfaceChroma + 0.002).toFixed(3)} ${surfaceHue})`,
    "--text-primary": `oklch(${textL.toFixed(3)} 0.014 ${surfaceHue})`,
    "--text-secondary": `oklch(${secondaryL.toFixed(3)} 0.016 ${surfaceHue})`,
    "--text-muted": `oklch(${mutedL.toFixed(3)} 0.018 ${surfaceHue})`,
    "--border-subtle": `oklch(${borderL.toFixed(3)} 0.015 ${surfaceHue})`,
    "--action-primary": `oklch(${accentL.toFixed(3)} ${resolvedAccentC.toFixed(3)} ${normalizedHue})`,
    "--action-primary-fg": `oklch(${accentTextL.toFixed(3)} 0.010 ${normalizedHue})`,
    ...(anchor
      ? {
          "--brand-anchor-oklch": `oklch(${anchor.L.toFixed(3)} ${anchor.C.toFixed(3)} ${Number(anchor.H.toFixed(2))})`,
        }
      : {}),
    ...(anchors.bgAnchor
      ? {
          "--bg-anchor-oklch": `oklch(${anchors.bgAnchor.L.toFixed(3)} ${anchors.bgAnchor.C.toFixed(3)} ${Number(anchors.bgAnchor.H.toFixed(2))})`,
        }
      : {}),
    // @deprecated aliases retained strictly for backward compatibility
    "--surface-primary": "var(--bg-workspace)",
    "--surface-card": "var(--bg-surface)",
    "--accent-primary": "var(--action-primary)",
    "--accent-foreground": "var(--action-primary-fg)",
  };

  return {
    mode: modeName,
    polarity: isDarkLike ? "low-luminance" : "high-luminance",
    tokens,
  };
}

export function deTokensOklch(input = {}, ctx = {}) {
  const themeModes = normalizeThemeModes(input.themeModes);
  const anchor = typeof input.anchorHex === "string" && input.anchorHex.trim()
    ? hexToOklch(input.anchorHex)
    : null;
  const bgAnchor = typeof input.bgAnchorHex === "string" && input.bgAnchorHex.trim()
    ? hexToOklch(input.bgAnchorHex)
    : null;
  const brandHue = Number.isFinite(Number(input.brandHue))
    ? ((Number(input.brandHue) % 360) + 360) % 360
    : anchor
      ? Number(anchor.H.toFixed(2))
      : 252;
  const accentChroma = Number.isFinite(Number(input.accentChroma))
    ? Math.min(0.28, Math.max(0.04, Number(input.accentChroma)))
    : anchor
      ? anchor.C
      : 0.15;
  const themes = {};
  const cssBlocks = [];
  for (const mode of themeModes) {
    const palette = buildModePalette(mode, brandHue, accentChroma, { anchor, bgAnchor });
    themes[mode] = palette;
    const decls = Object.entries(palette.tokens)
      .map(([k, v]) => `  ${k}: ${v};`)
      .join("\n");
    cssBlocks.push(`[data-theme="${mode}"] {\n${decls}\n}`);
  }
  return {
    tool: "de-tokens-oklch",
    themeModes,
    brandHue,
    ...(anchor ? { anchorHex: input.anchorHex, anchorOklch: anchor } : {}),
    ...(bgAnchor ? { bgAnchorHex: input.bgAnchorHex, bgAnchorOklch: bgAnchor } : {}),
    themes,
    css: cssBlocks.join("\n\n"),
    hostUpgrade: resolveHostUpgrade("de-tokens-oklch", ctx.env),
  };
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttrValue(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function deBrandPreview(input = {}, ctx = {}) {
  const validatedModes = normalizeThemeModes(input.themeModes);
  const tokenResult = deTokensOklch(
    {
      themeModes: validatedModes,
      brandHue: input.brandHue,
      accentChroma: input.accentChroma,
      anchorHex: input.anchorHex,
      bgAnchorHex: input.bgAnchorHex,
    },
    ctx
  );
  const brandName = assertNoShellInjection(String(input.brandName ?? "Design Craft Studio"), "brandName");
  const safeBrandName = escapeHtml(brandName);
  const sections = tokenResult.themeModes
    .map((mode) => {
      return [
        `<section data-ff-id="preview-${mode}" data-theme="${mode}" style="background:var(--bg-workspace);color:var(--text-primary);padding:24px;border:1px solid var(--border-subtle);border-radius:10px;margin-bottom:16px;">`,
        `  <h2 style="margin:0 0 8px 0;">${safeBrandName} — ${mode}</h2>`,
        `  <p style="color:var(--text-secondary);margin:0 0 12px 0;">User-selected mode preview using semantic OKLCH variables.</p>`,
        `  <button type="button" style="background:var(--action-primary);color:var(--action-primary-fg);border:none;padding:8px 14px;border-radius:6px;">Primary Action</button>`,
        `</section>`,
      ].join("\n");
    })
    .join("\n");
  const html = [
    "<!doctype html>",
    `<html lang="en" data-theme="${tokenResult.themeModes[0]}">`,
    `<head><meta charset="utf-8"/><title>${safeBrandName} Brand Preview</title>`,
    `<style>${tokenResult.css}</style></head>`,
    `<body><main data-ff-id="brand-preview-root">${sections}</main></body>`,
    "</html>",
  ].join("\n");
  if (input.outputPath && ctx.rootDir) {
    writeJailedFile(ctx.rootDir, input.outputPath, html);
  }
  return {
    tool: "de-brand-preview",
    brandName,
    themeModes: tokenResult.themeModes,
    ...(tokenResult.anchorHex ? { anchorHex: tokenResult.anchorHex, anchorOklch: tokenResult.anchorOklch } : {}),
    ...(tokenResult.bgAnchorHex ? { bgAnchorHex: tokenResult.bgAnchorHex, bgAnchorOklch: tokenResult.bgAnchorOklch } : {}),
    html,
    hostUpgrade: resolveHostUpgrade("de-brand-preview", ctx.env),
  };
}

export function deExtractContract(input = {}, ctx = {}) {
  if (input.fetchUrl) {
    assertNoNetworkEgress(input.fetchUrl, "fetchUrl");
  }
  const archetypes = loadBundleJson("catalogs/reference-archetypes.json").archetypes ?? [];
  const reaAvailable = Boolean(input.reaEvidence && Array.isArray(input.reaEvidence.observations));
  if (reaAvailable) {
    const evidence = input.reaEvidence.observations.map((obs) => ({
      aspect: String(obs.aspect ?? "layout"),
      value: String(obs.value ?? ""),
      source: ["observed", "provided", "inferred"].includes(obs.source) ? obs.source : "observed",
    }));
    return {
      tool: "de-extract-contract",
      sourceMode: "rea-upstream",
      referenceName: String(input.referenceName ?? "external-reference"),
      evidence,
      matrix: {
        keep: input.reaEvidence.keep ?? ["layout rhythm", "information hierarchy"],
        change: input.reaEvidence.change ?? ["brand color tokens", "typography pair", "domain copy"],
        doNotCopy: input.reaEvidence.doNotCopy ?? ["trademarks", "logos", "proprietary business logic"],
      },
      hostUpgrade: resolveHostUpgrade("de-extract-contract", ctx.env),
    };
  }
  const fallback =
    archetypes.find((a) => a.id === input.archetypeId) ??
    archetypes[0];
  return {
    tool: "de-extract-contract",
    sourceMode: "offline-archetype-fallback",
    fallbackCatalog: "catalogs/reference-archetypes.json",
    archetypeId: fallback.id,
    visualGrammar: fallback.visualGrammar,
    evidence: [
      { aspect: "density", value: fallback.density, source: "provided" },
      { aspect: "borderStyle", value: fallback.visualGrammar.borderStyle, source: "provided" },
      { aspect: "typography", value: fallback.visualGrammar.typographyPair.display, source: "provided" },
    ],
    matrix: {
      keep: fallback.keep,
      change: fallback.change,
      doNotCopy: fallback.doNotCopy,
    },
    hostUpgrade: resolveHostUpgrade("de-extract-contract", ctx.env),
  };
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function isMatchingTargetOpenTag(openTag, escapedTargetId) {
  const targetAttrRe = new RegExp(`\\bdata-ff-id\\s*=\\s*(?:"${escapedTargetId}"|'${escapedTargetId}'|${escapedTargetId}(?=[\\s/>]))`);
  return targetAttrRe.test(openTag);
}

function findMatchingTagSpan(html, targetId) {
  const escaped = escapeRegex(targetId);
  let cursor = 0;
  while (cursor < html.length) {
    const lt = html.indexOf("<", cursor);
    if (lt === -1) return null;
    if (html.startsWith("<!--", lt)) {
      const commentEnd = html.indexOf("-->", lt + 4);
      cursor = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }
    const openMatch = html.slice(lt).match(/^<([a-zA-Z0-9-]+)(?=[\s>/])/);
    if (!openMatch) {
      cursor = lt + 1;
      continue;
    }
    const tagName = openMatch[1];
    const gt = findQuotedTagClose(html, lt + 1);
    if (gt === -1) return null;
    const openEnd = gt + 1;
    const openTag = html.slice(lt, openEnd);
    if (!isMatchingTargetOpenTag(openTag, escaped)) {
      cursor = openEnd;
      continue;
    }
    if (/\/>\s*$/.test(openTag) || VOID_HTML_TAGS.has(tagName.toLowerCase())) {
      return {
        openStart: lt,
        openEnd,
        closeStart: openEnd,
        closeEnd: openEnd,
        openTag,
        inner: "",
        closeTag: "",
      };
    }
    const tagNameLower = tagName.toLowerCase();
    let depth = 1;
    let scan = openEnd;
    while (scan < html.length) {
      const nextLt = html.indexOf("<", scan);
      if (nextLt === -1) return null;
      if (html.startsWith("<!--", nextLt)) {
        const cEnd = html.indexOf("-->", nextLt + 4);
        scan = cEnd === -1 ? html.length : cEnd + 3;
        continue;
      }
      const tokMatch = html.slice(nextLt).match(/^<(\/)?([a-zA-Z0-9-]+)(?=[\s>/])/);
      if (!tokMatch) {
        scan = nextLt + 1;
        continue;
      }
      const tokGt = findQuotedTagClose(html, nextLt + 1);
      if (tokGt === -1) return null;
      const tokEnd = tokGt + 1;
      if (tokMatch[2].toLowerCase() === tagNameLower) {
        const tokStr = html.slice(nextLt, tokEnd);
        if (tokMatch[1] === "/") {
          depth -= 1;
          if (depth === 0) {
            return {
              openStart: lt,
              openEnd,
              closeStart: nextLt,
              closeEnd: tokEnd,
              openTag,
              inner: html.slice(openEnd, nextLt),
              closeTag: tokStr,
            };
          }
        } else if (!/\/>\s*$/.test(tokStr)) {
          depth += 1;
        }
      }
      scan = tokEnd;
    }
    return null;
  }
  return null;
}

const URI_ATTR_NAMES = new Set(["href", "src", "action", "formaction", "poster", "data", "xlink:href", "ping"]);

function sanitizeSrcsetValue(rawVal) {
  return String(rawVal ?? "")
    .split(",")
    .map((entry) => {
      const trimmed = entry.trim();
      if (!trimmed) return "";
      const parts = trimmed.split(/\s+/);
      const urlPart = parts[0] ?? "";
      const rest = parts.slice(1).join(" ");
      const safeUrl = isUnsafeUriScheme(urlPart) ? "#" : urlPart;
      return rest ? `${safeUrl} ${rest}` : safeUrl;
    })
    .filter(Boolean)
    .join(", ");
}

function hasUnsafeSrcsetUrl(rawVal) {
  return String(rawVal ?? "")
    .split(",")
    .some((entry) => {
      const firstToken = entry.trim().split(/\s+/)[0] ?? "";
      return Boolean(firstToken) && isUnsafeUriScheme(firstToken);
    });
}

function hasUnsafePingList(rawVal) {
  return String(rawVal ?? "")
    .trim()
    .split(/\s+/)
    .some((token) => Boolean(token) && isUnsafeUriScheme(token));
}

function sanitizePingList(rawVal) {
  return String(rawVal ?? "")
    .trim()
    .split(/\s+/)
    .map((token) => (isUnsafeUriScheme(token) ? "#" : token))
    .filter(Boolean)
    .join(" ");
}

function extractCssUrlTargets(styleVal) {
  const decoded = decodeBasicHtmlEntities(String(styleVal ?? "")).replace(/\/\*[\s\S]*?\*\//g, "");
  const targets = [];
  const urlRe = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;
  let m;
  while ((m = urlRe.exec(decoded)) !== null) {
    targets.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  }
  return targets;
}

function hasUnsafeStyleValue(styleVal) {
  const decoded = decodeBasicHtmlEntities(String(styleVal ?? "")).replace(/\/\*[\s\S]*?\*\//g, "");
  if (/(?:expression\s*\(|-moz-binding\s*:|behavior\s*:)/i.test(decoded)) return true;
  return extractCssUrlTargets(decoded).some((u) => isUnsafeUriScheme(u));
}

function sanitizeStyleValue(styleVal) {
  if (/(?:expression\s*\(|-moz-binding\s*:|behavior\s*:)/i.test(decodeBasicHtmlEntities(String(styleVal ?? "")))) {
    return "";
  }
  return String(styleVal ?? "").replace(/url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi, (full, d1, d2, d3) => {
    const target = (d1 ?? d2 ?? d3 ?? "").trim();
    return isUnsafeUriScheme(target) ? "url(#)" : full;
  });
}
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);/i;
const DANGEROUS_HTML_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "foreignobject",
  "style",
  "meta",
  "base",
  "link",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "form",
]);

function decodeBasicHtmlEntities(str) {
  return String(str ?? "")
    .replace(/&#(\d+);?/g, (_, d) => {
      const code = Number(d);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&(?:colon|tab|newline);/gi, (ent) => {
      const lower = ent.toLowerCase();
      if (lower === "&colon;") return ":";
      if (lower === "&tab;") return "\t";
      if (lower === "&newline;") return "\n";
      return ent;
    });
}

function isUnsafeUriScheme(rawVal) {
  const decoded = decodeBasicHtmlEntities(rawVal);
  // Strip ASCII whitespace & control characters browsers ignore before URI schemes
  let compact = "";
  for (let i = 0; i < decoded.length; i += 1) {
    if (decoded.charCodeAt(i) > 0x20) {
      compact += decoded[i];
    }
  }
  const lower = compact.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) {
    return true;
  }
  if (lower.startsWith("data:")) {
    return !SAFE_DATA_IMAGE_RE.test(lower);
  }
  return false;
}

function findQuotedTagClose(html, gtStart) {
  let quote = "";
  for (let i = gtStart; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function sanitizeTagAttributes(attrSlice) {
  const out = [];
  let i = 0;
  const len = attrSlice.length;
  while (i < len) {
    while (i < len && (/\s/.test(attrSlice[i]) || attrSlice[i] === "/")) {
      i += 1;
    }
    if (i >= len) break;
    const nameStart = i;
    while (i < len && !/[\s=\/>]/.test(attrSlice[i])) {
      i += 1;
    }
    const name = attrSlice.slice(nameStart, i);
    const nameLower = name.toLowerCase();
    while (i < len && /\s/.test(attrSlice[i])) i += 1;
    let hasEq = false;
    let val = "";
    let quoted = false;
    if (i < len && attrSlice[i] === "=") {
      hasEq = true;
      i += 1;
      while (i < len && /\s/.test(attrSlice[i])) i += 1;
      if (i < len && (attrSlice[i] === '"' || attrSlice[i] === "'")) {
        const q = attrSlice[i];
        quoted = true;
        i += 1;
        const vStart = i;
        while (i < len && attrSlice[i] !== q) i += 1;
        val = attrSlice.slice(vStart, i);
        if (i < len && attrSlice[i] === q) i += 1;
      } else {
        const vStart = i;
        while (i < len && !/[\s>]/.test(attrSlice[i])) i += 1;
        val = attrSlice.slice(vStart, i);
      }
    }
    if (!/^[a-zA-Z][a-zA-Z0-9:-]*$/.test(name)) continue;
    if (nameLower.startsWith("on") || nameLower === "srcdoc" || nameLower === "attributename") {
      continue;
    }
    if (hasEq) {
      let safeVal = val;
      if (nameLower === "ping") {
        safeVal = sanitizePingList(val);
      } else if (nameLower === "srcset") {
        safeVal = sanitizeSrcsetValue(val);
      } else if (nameLower === "style") {
        safeVal = sanitizeStyleValue(val);
      } else if (URI_ATTR_NAMES.has(nameLower) && isUnsafeUriScheme(val)) {
        safeVal = "#";
      }
      out.push(`${name}="${escapeAttrValue(decodeBasicHtmlEntities(safeVal))}"`);
    } else if (!quoted) {
      out.push(name);
    }
  }
  return out.length > 0 ? ` ${out.join(" ")}` : "";
}

function sanitizePatchInnerHtml(rawHtml) {
  const input = String(rawHtml ?? "");
  let result = "";
  let i = 0;
  let skippingTag = null;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      if (!skippingTag) result += input.slice(i);
      break;
    }
    if (!skippingTag && lt > i) {
      result += input.slice(i, lt);
    }
    if (input.startsWith("<!--", lt)) {
      const endComment = input.indexOf("-->", lt + 4);
      i = endComment === -1 ? input.length : endComment + 3;
      continue;
    }
    const gt = findQuotedTagClose(input, lt + 1);
    if (gt === -1) break;
    const rawInside = input.slice(lt + 1, gt);
    const trimmed = rawInside.trim();
    const isClose = trimmed.startsWith("/");
    const afterSlash = isClose ? trimmed.slice(1).trim() : trimmed;
    const nameMatch = afterSlash.match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!nameMatch) {
      i = gt + 1;
      continue;
    }
    const tagName = nameMatch[1];
    const tagLower = tagName.toLowerCase();
    const selfClosing = !isClose && /\/\s*$/.test(afterSlash);
    if (skippingTag) {
      if (isClose && tagLower === skippingTag) {
        skippingTag = null;
      }
      i = gt + 1;
      continue;
    }
    if (DANGEROUS_HTML_TAGS.has(tagLower)) {
      if (!isClose && !selfClosing && (tagLower === "script" || tagLower === "style" || tagLower === "iframe" || tagLower === "object" || tagLower === "foreignobject")) {
        skippingTag = tagLower;
      }
      i = gt + 1;
      continue;
    }
    if (isClose) {
      result += `</${tagName}>`;
    } else {
      const attrRaw = afterSlash.slice(tagName.length).replace(/\/\s*$/, "");
      const cleanAttrs = sanitizeTagAttributes(attrRaw);
      result += `<${tagName}${cleanAttrs}${selfClosing ? " /" : ""}>`;
    }
    i = gt + 1;
  }
  return result;
}

function applySinglePatch(html, patch) {
  const targetId = assertNoShellInjection(String(patch.targetId ?? ""), "targetId");
  const span = findMatchingTagSpan(html, targetId);
  if (!span) {
    return { html, applied: false };
  }
  let { openTag, inner } = span;
  const { openStart, closeEnd, closeTag } = span;
  if (patch.op === "setText") {
    inner = escapeHtml(String(patch.value ?? ""));
  } else if (patch.op === "replaceInnerHtml") {
    inner = sanitizePatchInnerHtml(patch.value ?? "");
  } else if (patch.op === "setAttr" && patch.attr) {
    const attrName = assertNoShellInjection(String(patch.attr), "attr").trim();
    const attrLower = attrName.toLowerCase();
    if (!/^[a-zA-Z][a-zA-Z0-9:-]*$/.test(attrName)) {
      throw new PathJailError("INVALID_ATTR_NAME", `Invalid attribute name '${attrName}'`);
    }
    if (attrLower.startsWith("on") || attrLower === "srcdoc" || attrLower === "attributename") {
      throw new PathJailError("FORBIDDEN_ATTR_NAME", `Disallowed event/active attribute '${attrName}'`);
    }
    const rawVal = String(patch.value ?? "");
    const hasBlockedUrl =
      (attrLower === "ping" && hasUnsafePingList(rawVal)) ||
      (attrLower === "srcset" && hasUnsafeSrcsetUrl(rawVal)) ||
      (attrLower === "style" && hasUnsafeStyleValue(rawVal)) ||
      (URI_ATTR_NAMES.has(attrLower) && isUnsafeUriScheme(rawVal));
    if (hasBlockedUrl) {
      throw new PathJailError("FORBIDDEN_URI_SCHEME", `Disallowed unsafe URI scheme in '${attrName}'`);
    }
    const attrRegex = new RegExp(`\\b${escapeRegex(attrName)}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, "i");
    const safeVal = escapeAttrValue(rawVal);
    const replacement = `${attrName}="${safeVal}"`;
    openTag = attrRegex.test(openTag)
      ? openTag.replace(attrRegex, () => replacement)
      : openTag.replace(/(\s*\/?>)$/, (_, end) => ` ${replacement}${end.startsWith("/") ? "/" : ""}>`);
  } else if (patch.op === "addClass" && patch.value) {
    const incomingTokens = String(patch.value)
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const classAttrRe = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
    if (classAttrRe.test(openTag)) {
      openTag = openTag.replace(classAttrRe, (_, dVal, sVal, uVal) => {
        const cur = dVal ?? sVal ?? uVal ?? "";
        const merged = Array.from(new Set([...cur.split(/\s+/).filter(Boolean), ...incomingTokens]));
        return `class="${escapeAttrValue(merged.join(" "))}"`;
      });
    } else {
      const merged = Array.from(new Set(incomingTokens));
      openTag = openTag.replace(/(\s*\/?>)$/, (_, end) => ` class="${escapeAttrValue(merged.join(" "))}"${end.startsWith("/") ? "/" : ""}>`);
    }
  }
  const patched = html.slice(0, openStart) + `${openTag}${inner}${closeTag}` + html.slice(closeEnd);
  return {
    html: patched,
    applied: true,
  };
}

export function dePatchDom(input = {}, ctx = {}) {
  let html = typeof input.html === "string" ? input.html : "";
  if (!html && input.filePath) {
    html = readJailedFile(ctx.rootDir, input.filePath);
  }
  const patches = Array.isArray(input.patches) ? input.patches : [];
  let appliedCount = 0;
  const missingTargets = [];
  for (const patch of patches) {
    const res = applySinglePatch(html, patch);
    html = res.html;
    if (res.applied) {
      appliedCount += 1;
    } else {
      missingTargets.push(String(patch.targetId ?? ""));
    }
  }
  if (input.filePath && input.writeBack && ctx.rootDir) {
    writeJailedFile(ctx.rootDir, input.filePath, html);
  }
  const checksum = crypto.createHash("sha256").update(html).digest("hex").slice(0, 16);
  return {
    tool: "de-patch-dom",
    appliedCount,
    missingTargets,
    checksum,
    patchedHtml: html,
    hostUpgrade: resolveHostUpgrade("de-patch-dom", ctx.env),
  };
}

const CATALOG_FILE_ALLOWLIST = {
  "motion-archetypes": "motion-archetypes.json",
  "motion-feels": "motion-feels.json",
  "surface-fx-uniforms": "surface-fx-uniforms.json",
  "craft-recipes": "craft-recipes.json",
  "popular-components.fe": "popular-components.fe.json",
  "popular-components.deck": "popular-components.deck.json",
  "domain-blueprints": "domain-blueprints.json",
  "reference-archetypes": "reference-archetypes.json",
  "awesome-re-ui-catalog": "awesome-re-ui-catalog.json",
  "surface-skins-oklch": "surface-skins-oklch.json",
  "design-systems": "design-systems/index.json",
  "design-system-slices": "design-systems/slices.json",
};

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function readCatalogJson(fileName) {
  return JSON.parse(readJailedFile(BUNDLE_ROOT, `catalogs/${fileName}`));
}

function extractCatalogItems(catalogKey, data) {
  if (Array.isArray(data)) return data;
  if (catalogKey === "reference-archetypes" && Array.isArray(data?.archetypes)) {
    const sources = Array.isArray(data.inspirationSources)
      ? data.inspirationSources.map((src) => ({ ...src, kind: "inspiration-source" }))
      : [];
    return [...data.archetypes, ...sources];
  }
  if (catalogKey === "design-system-slices" && data && typeof data === "object") {
    return [
      ...(Array.isArray(data.components) ? data.components.map((x) => ({ sliceKind: "components", ...x })) : []),
      ...(Array.isArray(data.typography) ? data.typography.map((x) => ({ sliceKind: "typography", ...x })) : []),
      ...(Array.isArray(data.palettes) ? data.palettes.map((x) => ({ sliceKind: "palettes", ...x })) : []),
      ...(Array.isArray(data.qcPrinciples) ? data.qcPrinciples.map((x) => ({ sliceKind: "qcPrinciples", ...x })) : []),
    ];
  }
  if (Array.isArray(data?.archetypes)) return data.archetypes;
  if (Array.isArray(data?.feels)) return data.feels;
  if (Array.isArray(data?.skins)) return data.skins;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.components)) return data.components;
  if (Array.isArray(data?.blueprints)) return data.blueprints;
  if (Array.isArray(data?.patterns)) return data.patterns;
  if (Array.isArray(data?.entries)) return data.entries;
  if (data && typeof data === "object") {
    return Object.entries(data)
      .filter(([, val]) => Array.isArray(val) || (val && typeof val === "object"))
      .map(([key, val]) => ({ key, value: val, catalog: catalogKey }));
  }
  return [];
}

function computeSpringLinearCurve(stiffness, damping, mass) {
  const dt = 1 / 60;
  let x = 0;
  let v = 0;
  const target = 1;
  const samples = [0];
  let settledStep = 60;
  for (let step = 1; step <= 90; step++) {
    const force = -stiffness * (x - target) - damping * v;
    const accel = force / mass;
    v += accel * dt;
    x += v * dt;
    if (step % 5 === 0) {
      samples.push(Number(x.toFixed(4)));
    }
    if (Math.abs(target - x) < 0.002 && Math.abs(v) < 0.002) {
      settledStep = step;
      break;
    }
  }
  if (samples[samples.length - 1] !== 1) {
    samples.push(1);
  }
  return {
    linearCss: `linear(${samples.join(", ")})`,
    settledMs: Math.round(settledStep * dt * 1000),
  };
}

function computeParkMillerOrder(count, seed) {
  const mod = 2147483647;
  let state = Math.max(1, Math.min(mod - 1, Math.trunc(seed) || 1));
  const indices = Array.from({ length: count }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    state = (state * 48271) % mod;
    const j = state % (i + 1);
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  return indices;
}

export function deCatalogLookup(args = {}, ctx = {}) {
  const rawCatalog = String(args.catalog ?? "motion-archetypes")
    .trim()
    .replace(/\.json$/i, "");
  if (rawCatalog !== "all" && !Object.hasOwn(CATALOG_FILE_ALLOWLIST, rawCatalog)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported catalog '${rawCatalog}'. Valid: ${Object.keys(CATALOG_FILE_ALLOWLIST).join(", ")}, all`
    );
  }
  const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
  const surface = typeof args.surface === "string" ? args.surface.trim() : "";
  const categoryFilter = typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
  const themeModeFilter = typeof args.themeMode === "string" ? args.themeMode.trim().toLowerCase() : "";
  const sliceKindFilter = typeof args.sliceKind === "string" ? args.sliceKind.trim().toLowerCase() : "";
  const slugFilter = typeof args.slug === "string" ? args.slug.trim().toLowerCase() : "";
  const limit = Math.trunc(clampNumber(args.limit, 1, 100, 20));

  const targetKeys =
    rawCatalog === "all" ? Object.keys(CATALOG_FILE_ALLOWLIST) : [rawCatalog];
  const matched = [];
  let metadata = null;

  for (const key of targetKeys) {
    const data = readCatalogJson(CATALOG_FILE_ALLOWLIST[key]);
    if (rawCatalog !== "all") {
      const { archetypes: _a, items: _i, components: _c, blueprints: _b, ...rest } = data;
      metadata = rest;
    }
    for (const item of extractCatalogItems(key, data)) {
      if (categoryFilter && String(item?.category || "").toLowerCase() !== categoryFilter) {
        continue;
      }
      if (
        themeModeFilter &&
        (!Array.isArray(item?.themeModes) ||
          !item.themeModes.some((m) => String(m).toLowerCase() === themeModeFilter))
      ) {
        continue;
      }
      if (sliceKindFilter && String(item?.sliceKind || "").toLowerCase() !== sliceKindFilter) {
        continue;
      }
      if (slugFilter && String(item?.slug || "").toLowerCase() !== slugFilter) {
        continue;
      }
      if (surface) {
        const itemSurface = item?.surface;
        const allowedSurfaces = item?.allowedSurfaces;
        if (
          itemSurface &&
          itemSurface !== surface &&
          (!Array.isArray(allowedSurfaces) || !allowedSurfaces.includes(surface))
        ) {
          continue;
        }
        if (!itemSurface && Array.isArray(allowedSurfaces) && !allowedSurfaces.includes(surface)) {
          continue;
        }
      }
      if (query && !JSON.stringify(item).toLowerCase().includes(query)) {
        continue;
      }
      matched.push(rawCatalog === "all" ? { catalog: key, ...item } : item);
    }
  }

  return {
    ok: true,
    tool: "de-catalog-lookup",
    ...resolveHostUpgrade("de-catalog-lookup", ctx.env),
    catalog: rawCatalog,
    totalMatched: matched.length,
    items: matched.slice(0, limit),
    metadata,
  };
}

export function deCompileMotion(args = {}, ctx = {}) {
  const motionCatalog = readCatalogJson("motion-archetypes.json");
  const archetypeId = String(args.archetype ?? "reveal-up").trim();
  const entry = (motionCatalog.archetypes ?? []).find((a) => a.id === archetypeId);
  if (!entry) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unknown motion archetype '${archetypeId}'`
    );
  }
  const surface = String(args.surface ?? entry.allowedSurfaces?.[0] ?? "website").trim();
  const bezierTable = motionCatalog.bezierTable ?? {};
  const easeKey =
    typeof args.ease === "string" && Object.hasOwn(bezierTable, args.ease)
      ? args.ease
      : "editorialOut";
  const bezierPoints = bezierTable[easeKey] ?? [0.16, 1.0, 0.3, 1.0];
  const bezierCss = `cubic-bezier(${bezierPoints.join(", ")})`;

  const paramRanges = motionCatalog.paramRanges ?? {};
  const springRanges = motionCatalog.springRanges ?? {};
  const k = clampNumber(args.k, 0, 4, entry.defaults?.k ?? 0.75);
  const durationMs = Math.round(
    clampNumber(
      args.p1,
      (paramRanges.duration?.min ?? 0.12) * 1000,
      (paramRanges.duration?.max ?? 3.2) * 1000,
      entry.defaults?.p1 ?? 480
    )
  );
  const p2 = clampNumber(args.p2, 0, 2000, entry.defaults?.p2 ?? 0);
  const p3 = clampNumber(args.p3, 0, 2000, entry.defaults?.p3 ?? 60);
  const staggerMs = Math.round(clampNumber(args.staggerMs ?? p3, 0, 250, p3));
  const seed = Math.trunc(clampNumber(args.seed, 1, 2147483647, 1337));
  const count = Math.trunc(clampNumber(args.count, 1, 64, 6));

  const stiffness = clampNumber(
    args.spring?.stiffness,
    springRanges.stiffness?.min ?? 80,
    springRanges.stiffness?.max ?? 520,
    springRanges.stiffness?.default ?? 240
  );
  const damping = clampNumber(
    args.spring?.damping,
    springRanges.damping?.min ?? 10,
    springRanges.damping?.max ?? 48,
    springRanges.damping?.default ?? 24
  );
  const mass = clampNumber(
    args.spring?.mass,
    springRanges.mass?.min ?? 0.4,
    springRanges.mass?.max ?? 3.0,
    springRanges.mass?.default ?? 1.0
  );

  const springCurve = computeSpringLinearCurve(stiffness, damping, mass);
  const timingCss = args.useSpring ? springCurve.linearCss : bezierCss;
  const lcgOrder = computeParkMillerOrder(count, seed);
  const distancePx = Math.round(18 * Math.min(2, Math.max(0.25, k)));
  const blurPx = archetypeId.includes("blur") ? Math.round(clampNumber(p2 || 10, 0, 32, 10)) : 0;

  const cssSnippet = [
    `[data-cowok-motion="${archetypeId}"] {`,
    `  --cowok-motion-dur: ${durationMs}ms;`,
    `  --cowok-motion-stagger: ${staggerMs}ms;`,
    `  --cowok-motion-ease: ${timingCss};`,
    `  will-change: transform, opacity${blurPx > 0 ? ", filter" : ""};`,
    `  transition: transform var(--cowok-motion-dur) var(--cowok-motion-ease), opacity var(--cowok-motion-dur) var(--cowok-motion-ease)${blurPx > 0 ? ", filter var(--cowok-motion-dur) var(--cowok-motion-ease)" : ""};`,
    `}`,
    `[data-cowok-motion="${archetypeId}"]:not(.is-inview) {`,
    `  opacity: 0;`,
    `  transform: translate3d(0, ${distancePx}px, 0);`,
    ...(blurPx > 0 ? [`  filter: blur(${blurPx}px);`] : []),
    `}`,
    `[data-cowok-motion="${archetypeId}"].is-inview {`,
    `  opacity: 1;`,
    `  transform: translate3d(0, 0, 0);`,
    ...(blurPx > 0 ? [`  filter: blur(0px);`] : []),
    `}`,
  ].join("\n");

  const reducedMotionCss = [
    `@media (prefers-reduced-motion: reduce) {`,
    `  [data-cowok-motion="${archetypeId}"] {`,
    `    transition: none !important;`,
    `    animation: none !important;`,
    `    opacity: 1 !important;`,
    `    transform: none !important;`,
    `    filter: none !important;`,
    `  }`,
    `}`,
  ].join("\n");

  const runtimeBootstrapSnippet = [
    `(function(){`,
    `  var nodes=document.querySelectorAll('[data-cowok-motion]');`,
    `  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;`,
    `  if(reduced||!('IntersectionObserver' in window)){`,
    `    nodes.forEach(function(n){n.classList.add('is-inview');});return;`,
    `  }`,
    `  var io=new IntersectionObserver(function(entries){`,
    `    entries.forEach(function(e){if(e.isIntersecting){e.target.classList.add('is-inview');io.unobserve(e.target);}});`,
    `  },{threshold:0.12});`,
    `  nodes.forEach(function(n,i){n.style.transitionDelay=((i%${count})*${staggerMs})+'ms';io.observe(n);});`,
    `})();`,
  ].join("");

  const climaxPreset = typeof args.climaxPreset === "string" && args.climaxPreset.trim()
    ? args.climaxPreset.trim()
    : null;
  const shouldEmitClimax = Boolean(args.emitClimaxModule) || Boolean(climaxPreset);
  const climaxModuleJs = shouldEmitClimax
    ? buildClimaxMotionModule(climaxPreset ?? "all", { durationMs, staggerMs, seed, bezierCss })
    : undefined;

  return {
    ok: true,
    tool: "de-compile-motion",
    ...resolveHostUpgrade("de-compile-motion", ctx.env),
    archetype: archetypeId,
    surface,
    ease: easeKey,
    bezierCss,
    springLinearCss: springCurve.linearCss,
    springSettledMs: springCurve.settledMs,
    params: { k, p1: durationMs, p2, p3, staggerMs, seed, count, stiffness, damping, mass },
    lcgOrder,
    catalogEntry: entry,
    cssSnippet,
    reducedMotionCss,
    runtimeBootstrapSnippet,
    ...(shouldEmitClimax ? { climaxPreset: climaxPreset ?? "all", climaxModuleJs } : {}),
  };
}

function buildClimaxMotionModule(preset, opts) {
  const dur = Math.max(120, Math.min(2400, Number(opts?.durationMs ?? 480)));
  const header = [
    `// Generated by design-craft de-compile-motion (dependency-free, prefers-reduced-motion aware)`,
    `const isReducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);`,
    `const resolveThemeTokenColor = (el, tokenNames, fallback = "currentColor") => { if (typeof getComputedStyle !== "function" || typeof document === "undefined") return fallback; const styles = [el ? getComputedStyle(el) : null, getComputedStyle(document.documentElement)]; for (const name of tokenNames) { for (const s of styles) { const v = s ? s.getPropertyValue(name).trim() : ""; if (v) return v; } } return fallback; };`,
  ];

  const blocks = {
    "volumetric-violet-rays": `
export function initVolumetricVioletRays(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return { dispose() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { dispose() {} };
  const accentColor = resolveThemeTokenColor(canvas, ["--cowok-skin-accent", "--action-primary", "--accent-primary"], String(options.accentColor || "CanvasText"));
  let rafId = 0;
  let stopped = false;
  const drawFrame = (t) => {
    const w = canvas.width || 640;
    const h = canvas.height || 360;
    ctx.clearRect(0, 0, w, h);
    const beamCount = 5;
    for (let i = 0; i < beamCount; i += 1) {
      const phase = t * 0.0008 + i * 0.9;
      const x0 = w * (0.18 + i * 0.16) + Math.sin(phase) * 24;
      const grad = ctx.createLinearGradient(x0, 0, x0 + w * 0.18, h);
      grad.addColorStop(0, accentColor);
      grad.addColorStop(1, "transparent");
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x0 - 24, 0);
      ctx.lineTo(x0 + 24, 0);
      ctx.lineTo(x0 + w * 0.26, h);
      ctx.lineTo(x0 + w * 0.08, h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  };
  if (isReducedMotion()) {
    drawFrame(0);
    return { dispose() {} };
  }
  const tick = (now) => {
    if (stopped) return;
    drawFrame(now);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  return {
    dispose() {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}`,
    "flip-live-kanban": `
export function initFlipLiveKanban(container, options = {}) {
  if (!container) return { flipMove() {}, dispose() {} };
  const duration = Number.isFinite(Number(options.durationMs)) ? Number(options.durationMs) : ${dur};
  const flipMove = (cardEl, targetColumnEl) => {
    if (!cardEl || !targetColumnEl) return;
    const first = cardEl.getBoundingClientRect();
    targetColumnEl.appendChild(cardEl);
    if (isReducedMotion() || typeof cardEl.animate !== "function") return;
    const last = cardEl.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    cardEl.animate(
      [{ transform: "translate3d(" + dx + "px, " + dy + "px, 0)" }, { transform: "translate3d(0, 0, 0)" }],
      { duration, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    );
  };
  return { flipMove, dispose() {} };
}`,
    "shared-bento-underglow": `
export function initSharedBentoUnderglow(rootEl) {
  if (!rootEl || typeof rootEl.addEventListener !== "function") return { dispose() {} };
  const onPointerMove = (evt) => {
    if (isReducedMotion()) return;
    const rect = rootEl.getBoundingClientRect();
    const x = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const y = ((evt.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    rootEl.style.setProperty("--glow-x", x.toFixed(2) + "%");
    rootEl.style.setProperty("--glow-y", y.toFixed(2) + "%");
  };
  rootEl.addEventListener("pointermove", onPointerMove, { passive: true });
  return {
    dispose() {
      rootEl.removeEventListener("pointermove", onPointerMove);
    },
  };
}`,
    "prism-beam-particles": `
export function initPrismBeamParticles(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return { dispose() {} };
  const ctx = canvas.getContext("2d");
  if (!ctx) return { dispose() {} };
  const count = Math.min(48, Math.max(8, Number(options.count ?? 24)));
  const particles = Array.from({ length: count }, (_, idx) => ({
    x: ((idx * 73) % 100) / 100,
    y: ((idx * 41) % 100) / 100,
    vx: 0.0004 + (idx % 5) * 0.00015,
    r: 1.5 + (idx % 3),
  }));
  let rafId = 0;
  let stopped = false;
  const render = () => {
    const w = canvas.width || 640;
    const h = canvas.height || 360;
    const particleColor = resolveThemeTokenColor(canvas, ["--cowok-skin-accent", "--action-primary", "--accent-primary"], String(options.accentColor || "CanvasText"));
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = 0.65;
    ctx.fillStyle = particleColor;
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
      ctx.fill();
      if (!isReducedMotion()) {
        p.x = (p.x + p.vx) % 1;
      }
    }
    ctx.restore();
  };
  if (isReducedMotion()) {
    render();
    return { dispose() {} };
  }
  const tick = () => {
    if (stopped) return;
    render();
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  return {
    dispose() {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}`,
  };

  if (preset !== "all" && Object.hasOwn(blocks, preset)) {
    return `${header.join("\n")}\n${blocks[preset]}\n`;
  }
  return `${header.join("\n")}\n${Object.values(blocks).join("\n")}\n`;
}

const SESSION_STATE_REL = ".cowok-design/session-state.json";
const SESSION_HMAC_KEY_REL = ".cowok-design/.session-hmac.key";

export function computeFileSha256(content) {
  return crypto.createHash("sha256").update(String(content ?? ""), "utf8").digest("hex");
}

function isFrameworkSourceRoot(rootDir) {
  if (!rootDir) return true;
  return (
    path.resolve(rootDir) === BUNDLE_ROOT ||
    (fs.existsSync(path.join(rootDir, "packages/design-craft/plugin.json")) &&
      fs.existsSync(path.join(rootDir, "pnpm-workspace.yaml")))
  );
}

const SESSION_HMAC_KEY_RE = /^[0-9a-f]{32,}$/i;

function validateHmacKeyHex(raw) {
  const key = String(raw ?? "").trim();
  if (!SESSION_HMAC_KEY_RE.test(key)) {
    throw new PathJailError(
      "INVALID_HMAC_KEY",
      `Session HMAC key '${SESSION_HMAC_KEY_REL}' must be at least 32 hexadecimal characters`
    );
  }
  return key;
}

function ensureSessionHmacKey(rootDir) {
  const safePath = assertSafePath(rootDir, SESSION_HMAC_KEY_REL);
  let exists = false;
  try {
    fs.lstatSync(safePath);
    exists = true;
  } catch (err) {
    if (!err || err.code !== "ENOENT") throw err;
  }
  if (exists) {
    return validateHmacKeyHex(readJailedFile(rootDir, SESSION_HMAC_KEY_REL));
  }
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  const keyHex = crypto.randomBytes(32).toString("hex");
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  try {
    const fd = fs.openSync(safePath, flags, 0o600);
    try {
      fs.writeSync(fd, `${keyHex}\n`, 0, "utf8");
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(safePath, 0o600);
    return keyHex;
  } catch (err) {
    if (err && err.code === "EEXIST") {
      return validateHmacKeyHex(readJailedFile(rootDir, SESSION_HMAC_KEY_REL));
    }
    throw err;
  }
}

function readSessionHmacKey(rootDir) {
  try {
    return readJailedFile(rootDir, SESSION_HMAC_KEY_REL).trim();
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

function computeReceiptHmac(keyHex, rec) {
  const canonical = {
    receiptId: rec.receiptId ?? null,
    ts: rec.ts ?? null,
    runId: rec.runId ?? null,
    waveId: rec.waveId ?? null,
    agentRole: rec.agentRole ?? null,
    surface: rec.surface ?? null,
    targetSha256: rec.targetSha256 ?? null,
    transport: rec.transport ?? null,
    tool: rec.tool ?? null,
    skillsLoaded: Array.isArray(rec.skillsLoaded) ? [...rec.skillsLoaded].sort() : [],
    lessonsLoaded: Array.isArray(rec.lessonsLoaded) ? [...rec.lessonsLoaded].sort() : [],
  };
  return crypto.createHmac("sha256", keyHex).update(JSON.stringify(canonical)).digest("hex");
}

function computeResourceEventHmac(keyHex, ev) {
  const canonical = {
    ts: ev.ts ?? null,
    uri: ev.uri ?? null,
    kind: ev.kind ?? null,
    slug: ev.slug ?? null,
    transport: ev.transport ?? null,
    waveId: ev.waveId ?? null,
    agentRole: ev.agentRole ?? null,
    runId: ev.runId ?? null,
  };
  return crypto.createHmac("sha256", keyHex).update(JSON.stringify(canonical)).digest("hex");
}

function readOrInitSessionState(rootDir) {
  let state = {
    schemaVersion: "1.0",
    updatedAt: Date.now(),
    skillsLoaded: [],
    lessonsLoaded: [],
    resourceReads: [],
    receipts: [],
  };
  try {
    const existing = JSON.parse(readJailedFile(rootDir, SESSION_STATE_REL));
    if (existing && typeof existing === "object") {
      state = {
        schemaVersion: "1.0",
        ...existing,
        skillsLoaded: Array.isArray(existing.skillsLoaded) ? existing.skillsLoaded : [],
        lessonsLoaded: Array.isArray(existing.lessonsLoaded) ? existing.lessonsLoaded : [],
        resourceReads: Array.isArray(existing.resourceReads) ? existing.resourceReads.slice(-199) : [],
        receipts: Array.isArray(existing.receipts) ? existing.receipts.slice(-99) : [],
      };
    }
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    if (!err || err.code !== "ENOENT") {
      throw err;
    }
  }
  return state;
}

export function appendSessionResourceEvent(rootDir, event = {}) {
  if (!rootDir || !fs.existsSync(rootDir) || !event || typeof event !== "object") {
    return null;
  }
  if (isFrameworkSourceRoot(rootDir) && process.env.DESIGN_CRAFT_ALLOW_ROOT_SESSION !== "1") {
    return null;
  }
  try {
    const keyHex = ensureSessionHmacKey(rootDir);
    const state = readOrInitSessionState(rootDir);
    const kind = String(event.kind ?? "").trim();
    const slug = String(event.slug ?? "").trim();
    const uri = String(event.uri ?? "").trim();
    if (kind === "skill" && slug && !state.skillsLoaded.includes(slug)) {
      state.skillsLoaded.push(slug);
    }
    if (kind === "lesson" && slug && !state.lessonsLoaded.includes(slug)) {
      state.lessonsLoaded.push(slug);
    }
    const evBase = {
      ts: Date.now(),
      uri,
      kind: kind || null,
      slug: slug || null,
      transport: event.transport ?? "mcp-stdio",
      waveId: event.waveId ?? null,
      agentRole: event.agentRole ?? null,
      runId: event.runId ?? state.runId ?? null,
    };
    evBase.hmac = computeResourceEventHmac(keyHex, evBase);
    state.resourceReads.push(evBase);
    state.updatedAt = Date.now();
    writeJailedFile(rootDir, SESSION_STATE_REL, JSON.stringify(state, null, 2) + "\n");
    return state;
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    return null;
  }
}

export function appendSessionReceipt(rootDir, entry) {
  if (!rootDir || !fs.existsSync(rootDir) || !entry || typeof entry !== "object") {
    return null;
  }
  if (isFrameworkSourceRoot(rootDir) && process.env.DESIGN_CRAFT_ALLOW_ROOT_SESSION !== "1") {
    return null;
  }
  try {
    const keyHex = ensureSessionHmacKey(rootDir);
    const state = readOrInitSessionState(rootDir);
    const now = Date.now();
    const skillsLoaded = Array.isArray(entry.skillsLoaded)
      ? [...new Set(entry.skillsLoaded.map(String))].sort()
      : [...new Set(state.skillsLoaded.map(String))].sort();
    const lessonsLoaded = Array.isArray(entry.lessonsLoaded)
      ? [...new Set(entry.lessonsLoaded.map(String))].sort()
      : [...new Set(state.lessonsLoaded.map(String))].sort();

    const recordBase = {
      ...entry,
      receiptId: entry.receiptId ?? crypto.randomUUID(),
      ts: entry.ts ?? now,
      runId: entry.runId ?? state.runId ?? null,
      waveId: entry.waveId ?? null,
      agentRole: entry.agentRole ?? null,
      surface: entry.surface ?? null,
      targetSha256: entry.targetSha256 ?? null,
      transport: entry.transport ?? "direct-import",
      tool: entry.tool ?? null,
      skillsLoaded,
      lessonsLoaded,
    };
    recordBase.hmac = computeReceiptHmac(keyHex, recordBase);

    state.updatedAt = now;
    state.receipts.push(recordBase);
    if (entry.spineSha256) {
      state.lockedSpineSha256 = entry.spineSha256;
    }
    if (entry.makeItYoursPath) {
      state.makeItYoursPath = entry.makeItYoursPath;
    }
    writeJailedFile(rootDir, SESSION_STATE_REL, JSON.stringify(state, null, 2) + "\n");
    return state;
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    return null;
  }
}

export function verifySessionReceipts(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) {
    return {
      valid: false,
      reason: "ROOT_DIR_MISSING",
      receiptCount: 0,
      verifiedCount: 0,
      invalidReceipts: [],
      verifiedReceipts: [],
      resourceEventCount: 0,
      verifiedResourceEventCount: 0,
      invalidResourceEvents: [],
      verifiedResourceEvents: [],
      state: null,
    };
  }
  let stateRaw;
  try {
    stateRaw = readJailedFile(rootDir, SESSION_STATE_REL);
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    if (err && err.code === "ENOENT") {
      return {
        valid: false,
        reason: "MISSING_SESSION_STATE",
        receiptCount: 0,
        verifiedCount: 0,
        invalidReceipts: [],
        verifiedReceipts: [],
        resourceEventCount: 0,
        verifiedResourceEventCount: 0,
        invalidResourceEvents: [],
        verifiedResourceEvents: [],
        state: null,
      };
    }
    throw err;
  }
  const keyHex = readSessionHmacKey(rootDir);
  if (!keyHex) {
    return {
      valid: false,
      reason: "MISSING_HMAC_KEY",
      receiptCount: 0,
      verifiedCount: 0,
      invalidReceipts: [],
      verifiedReceipts: [],
      resourceEventCount: 0,
      verifiedResourceEventCount: 0,
      invalidResourceEvents: [],
      verifiedResourceEvents: [],
      state: null,
    };
  }
  if (!SESSION_HMAC_KEY_RE.test(keyHex)) {
    return {
      valid: false,
      reason: "INVALID_HMAC_KEY",
      receiptCount: 0,
      verifiedCount: 0,
      invalidReceipts: [],
      verifiedReceipts: [],
      resourceEventCount: 0,
      verifiedResourceEventCount: 0,
      invalidResourceEvents: [],
      verifiedResourceEvents: [],
      state: null,
    };
  }
  let state;
  try {
    state = JSON.parse(stateRaw);
  } catch {
    return {
      valid: false,
      reason: "CORRUPT_SESSION_STATE",
      receiptCount: 0,
      verifiedCount: 0,
      invalidReceipts: [],
      verifiedReceipts: [],
      resourceEventCount: 0,
      verifiedResourceEventCount: 0,
      invalidResourceEvents: [],
      verifiedResourceEvents: [],
      state: null,
    };
  }
  const receipts = Array.isArray(state?.receipts) ? state.receipts : [];
  const invalidReceipts = [];
  const verifiedReceipts = [];
  let verifiedCount = 0;

  for (let i = 0; i < receipts.length; i += 1) {
    const rec = receipts[i];
    const provided = typeof rec?.hmac === "string" ? rec.hmac.trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(provided)) {
      invalidReceipts.push({
        index: i,
        receiptId: rec?.receiptId ?? null,
        reason: "MISSING_OR_MALFORMED_HMAC",
      });
      continue;
    }
    const expected = computeReceiptHmac(keyHex, rec);
    const a = Buffer.from(provided.toLowerCase(), "utf8");
    const b = Buffer.from(expected.toLowerCase(), "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      invalidReceipts.push({
        index: i,
        receiptId: rec?.receiptId ?? null,
        reason: "HMAC_MISMATCH",
      });
      continue;
    }
    verifiedCount += 1;
    verifiedReceipts.push(rec);
  }

  const resourceEvents = [
    ...(Array.isArray(state?.resourceReads) ? state.resourceReads : []),
    ...(Array.isArray(state?.resourceEvents) ? state.resourceEvents : []),
  ];
  const invalidResourceEvents = [];
  const verifiedResourceEvents = [];
  let verifiedResourceEventCount = 0;

  for (let i = 0; i < resourceEvents.length; i += 1) {
    const ev = resourceEvents[i];
    const provided = typeof ev?.hmac === "string" ? ev.hmac.trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(provided)) {
      invalidResourceEvents.push({
        index: i,
        uri: ev?.uri ?? null,
        reason: "MISSING_OR_MALFORMED_HMAC",
      });
      continue;
    }
    const expected = computeResourceEventHmac(keyHex, ev);
    const a = Buffer.from(provided.toLowerCase(), "utf8");
    const b = Buffer.from(expected.toLowerCase(), "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      invalidResourceEvents.push({
        index: i,
        uri: ev?.uri ?? null,
        reason: "HMAC_MISMATCH",
      });
      continue;
    }
    verifiedResourceEventCount += 1;
    verifiedResourceEvents.push(ev);
  }

  const valid = invalidReceipts.length === 0 && invalidResourceEvents.length === 0;
  const reason = invalidReceipts.length > 0
    ? "INVALID_RECEIPT_HMAC"
    : invalidResourceEvents.length > 0
      ? "INVALID_RESOURCE_EVENT_HMAC"
      : undefined;

  return {
    valid,
    ...(reason ? { reason } : {}),
    receiptCount: receipts.length,
    verifiedCount,
    invalidReceipts,
    verifiedReceipts,
    resourceEventCount: resourceEvents.length,
    verifiedResourceEventCount,
    invalidResourceEvents,
    verifiedResourceEvents,
    state,
  };
}

function checkBrandTypographyGuard(args, ctx, tokensCss) {
  if (!tokensCss) return null;
  let brandSpecContent = "";
  const candidates = args.brandSpecPath
    ? [String(args.brandSpecPath)]
    : [".cowok-design/specs/BRAND_IDENTITY.md", ".cowok-design/specs/02_BRAND_IDENTITY.md"];
  if (ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    for (const specCandidate of candidates) {
      try {
        brandSpecContent = readJailedFile(ctx.rootDir, specCandidate);
        if (brandSpecContent) break;
      } catch (err) {
        if (err instanceof PathJailError) throw err;
        if (!err || err.code !== "ENOENT") throw err;
      }
    }
  }
  if (!brandSpecContent) return null;

  const specBansSerifDisplay =
    /\bserif\b/i.test(brandSpecContent) &&
    (/\bitalic[- ]accent[- ]only\b/i.test(brandSpecContent) ||
      /serif.*(?:italic|accent|phrase|only|never|forbid)/i.test(brandSpecContent) ||
      /(?:italic|accent|phrase|only|never|forbid)[^\n]*serif/i.test(brandSpecContent) ||
      /never\s+use\s+(?:ui-)?serif/i.test(brandSpecContent) ||
      (/\bitalic\b/i.test(brandSpecContent) && /\baccent\b/i.test(brandSpecContent)));

  if (!specBansSerifDisplay) return null;

  const serifFamilyRe = /(?:\bGeorgia\b|\bTimes New Roman\b|\bTimes\b|\bui-serif\b|(?<!sans-)\bserif\b|\bPlayfair\b|\bInstrument Serif\b|\bCormorant\b|\bMerriweather\b)/i;
  for (const match of tokensCss.matchAll(/--font-display\s*:\s*([^;}{]+)[;}]?/gi)) {
    const displayValue = match[1];
    if (serifFamilyRe.test(displayValue)) {
      return {
        ok: false,
        tool: "de-lock-spine",
        errorCode: "BRAND_TYPOGRAPHY_VIOLATION",
        message: `02_BRAND_IDENTITY.md restricts serif to italic accents only, but --font-display assigns '${displayValue.trim()}'`,
      };
    }
  }
  return null;
}

/**
 * @param {Record<string, any>} [args]
 * @param {Record<string, any>} [ctx]
 * @returns {{ ok: boolean, tool: string, errorCode?: string, message?: string, spineSha256: string, climaxFxSha256?: string, [key: string]: any }}
 */
export function deLockSpine(args = {}, ctx = {}) {
  const projectName = String(args.projectName ?? "design-project").trim() || "design-project";
  const themeModes = Array.isArray(args.themeModes) && args.themeModes.length > 0 ? args.themeModes : ["light"];
  const components = Array.isArray(args.components) ? args.components : [];
  const commonBehaviors = Array.isArray(args.commonBehaviors) ? args.commonBehaviors : [];
  const climaxScenes = Array.isArray(args.climaxScenes) ? args.climaxScenes : [];
  const baseAssets = Array.isArray(args.assets) ? args.assets : [];

  if (components.length === 0) {
    throw new PathJailError("INVALID_PARAMS", "de-lock-spine requires non-empty components[] to lock canonical UI anatomy");
  }
  if (commonBehaviors.length === 0) {
    throw new PathJailError("INVALID_PARAMS", "de-lock-spine requires non-empty commonBehaviors[] for repeatable cross-surface reuse");
  }

  const tokensCss = String(args.tokensCss ?? "").trim();
  const sharedComponentsCss = String(args.sharedComponentsCss ?? "").trim();

  const typographyViolation = checkBrandTypographyGuard(args, ctx, tokensCss);
  if (typographyViolation) {
    return typographyViolation;
  }

  const climaxFxJs = typeof args.climaxFxJs === "string" && args.climaxFxJs.trim().length > 0
    ? args.climaxFxJs
    : null;
  const climaxFxSha256 = climaxFxJs ? computeFileSha256(climaxFxJs) : null;
  const assets = climaxFxSha256
    ? [
        ...baseAssets.filter((a) => a?.id !== "climax-fx"),
        { id: "climax-fx", path: ".cowok-design/spine/climax-fx.js", sha256: climaxFxSha256 },
      ]
    : baseAssets;

  const motionSpine = {
    schemaVersion: "1.0",
    projectName,
    themeModes,
    commonBehaviors,
    climaxScenes,
  };
  const assetManifest = {
    schemaVersion: "1.0",
    projectName,
    ...(climaxFxSha256 ? { climaxFxSha256 } : {}),
    assets,
  };
  const canonicalPayload = {
    projectName,
    themeModes,
    tokensCss,
    sharedComponentsCss,
    components,
    commonBehaviors,
    climaxScenes,
    assets,
    ...(climaxFxSha256 ? { climaxFxSha256 } : {}),
  };
  const spineSha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify(canonicalPayload))
    .digest("hex");

  motionSpine.spineSha256 = spineSha256;
  assetManifest.spineSha256 = spineSha256;

  const writtenPaths = [];
  const writeFiles = args.writeFiles !== false;
  if (writeFiles && ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    const spineFiles = [
      {
        rel: ".cowok-design/spine/tokens.css",
        content: (tokensCss || `/* Locked Spine Tokens (${spineSha256.slice(0, 12)}) */\n`) + "\n",
      },
      {
        rel: ".cowok-design/spine/shared-components.css",
        content: (sharedComponentsCss || `/* Locked Shared Components (${spineSha256.slice(0, 12)}) */\n`) + "\n",
      },
      {
        rel: ".cowok-design/spine/motion-spine.json",
        content: JSON.stringify(motionSpine, null, 2) + "\n",
      },
      {
        rel: ".cowok-design/spine/asset-manifest.json",
        content: JSON.stringify(assetManifest, null, 2) + "\n",
      },
      ...(climaxFxJs
        ? [
            {
              rel: ".cowok-design/spine/climax-fx.js",
              content: climaxFxJs.endsWith("\n") ? climaxFxJs : `${climaxFxJs}\n`,
            },
          ]
        : []),
    ];
    for (const f of spineFiles) {
      writeJailedFile(ctx.rootDir, f.rel, f.content);
      writtenPaths.push(f.rel);
    }
    appendSessionReceipt(ctx.rootDir, {
      tool: "de-lock-spine",
      transport: ctx.transport ?? "direct-import",
      waveId: ctx.waveId ?? "wave-1",
      agentRole: ctx.agentRole ?? "creative-motion-agent",
      surface: ctx.surface ?? "spine",
      targetSha256: ctx.targetSha256 ?? spineSha256,
      runId: ctx.runId ?? null,
      spineSha256,
      ...(climaxFxSha256 ? { climaxFxSha256 } : {}),
      components: components.length,
      commonBehaviors: commonBehaviors.length,
      climaxScenes: climaxScenes.length,
    });
  }

  return {
    ok: true,
    tool: "de-lock-spine",
    ...resolveHostUpgrade("de-lock-spine", ctx.env),
    projectName,
    spineSha256,
    ...(climaxFxSha256 ? { climaxFxSha256 } : {}),
    componentCount: components.length,
    commonBehaviorCount: commonBehaviors.length,
    climaxSceneCount: climaxScenes.length,
    assetCount: assets.length,
    writtenPaths,
    motionSpine,
    assetManifest,
  };
}

export function deEmitMakeItYours(args = {}, ctx = {}) {
  const projectName = String(args.projectName ?? "design-project").trim() || "design-project";
  const spineSha256 = typeof args.spineSha256 === "string" ? args.spineSha256.trim() : "";
  const slots = args.slots && typeof args.slots === "object" && !Array.isArray(args.slots) ? args.slots : {};
  const normalizedSlots = {
    copy: Array.isArray(slots.copy) ? slots.copy : [],
    brand: Array.isArray(slots.brand) ? slots.brand : [],
    focalAnchor: Array.isArray(slots.focalAnchor) ? slots.focalAnchor : [],
    productLayers: Array.isArray(slots.productLayers) ? slots.productLayers : [],
    pacing: Array.isArray(slots.pacing) ? slots.pacing : [],
  };
  const slotCount =
    normalizedSlots.copy.length +
    normalizedSlots.brand.length +
    normalizedSlots.focalAnchor.length +
    normalizedSlots.productLayers.length +
    normalizedSlots.pacing.length;

  const manifest = {
    schemaVersion: "1.0",
    projectName,
    spineSha256,
    generatedAt: Date.now(),
    slotCount,
    slots: normalizedSlots,
  };

  let outputPath = null;
  if (args.writeFile !== false && ctx.rootDir && fs.existsSync(ctx.rootDir)) {
    const rel = ".cowok-design/make-it-yours.json";
    writeJailedFile(ctx.rootDir, rel, JSON.stringify(manifest, null, 2) + "\n");
    outputPath = rel;
    appendSessionReceipt(ctx.rootDir, {
      tool: "de-emit-make-it-yours",
      transport: ctx.transport ?? "direct-import",
      waveId: ctx.waveId ?? "wave-1",
      agentRole: ctx.agentRole ?? "creative-motion-agent",
      surface: ctx.surface ?? "spine",
      targetSha256: ctx.targetSha256 ?? (spineSha256 || null),
      runId: ctx.runId ?? null,
      spineSha256,
      makeItYoursPath: rel,
      slotCount,
    });
  }

  return {
    ok: true,
    tool: "de-emit-make-it-yours",
    ...resolveHostUpgrade("de-emit-make-it-yours", ctx.env),
    schemaVersion: "1.0",
    projectName,
    spineSha256,
    slotCount,
    outputPath,
    manifest,
  };
}

export function deDetect3d(args = {}, ctx = {}) {
  return {
    ...detect3dAndRuntime(args, ctx),
    hostUpgrade: resolveHostUpgrade("de-detect-3d", ctx.env),
  };
}

export function deServePreview(args = {}, ctx = {}) {
  return {
    ...deServePreviewDescriptor(args, ctx),
    hostUpgrade: resolveHostUpgrade("de-serve-preview", ctx.env),
  };
}

export function dePrepMedia(args = {}, ctx = {}) {
  return {
    ...prepMediaManifest(args, ctx),
    hostUpgrade: resolveHostUpgrade("de-prep-media", ctx.env),
  };
}

export function deDesignLoopTool(args = {}, ctx = {}) {
  return {
    ...deDesignLoop(args, ctx),
    hostUpgrade: resolveHostUpgrade("de-design-loop", ctx.env),
  };
}

const PROJECT_CONTEXT_REL = ".cowok-design/specs/PROJECT_CONTEXT.md";
const PATTERN_LIBRARY_REL = ".cowok-design/specs/PATTERN_LIBRARY.md";
const DELIVERABLES_ROOT_REL = ".cowok-design/deliverables";
const PROMOTED_HEADER = "## Promoted Standards (Mandatory)";
const COLLECTED_HEADER = "## Collected Reference Library (Advisory)";

function assertValidSlug(rawSlug, label = "slug") {
  const clean = assertNoShellInjection(String(rawSlug ?? "").trim().toLowerCase(), label);
  if (!CAPSULE_SLUG_RE.test(clean)) {
    throw new PathJailError(
      "INVALID_SLUG",
      `${label} '${String(rawSlug ?? "")}' must match /^[a-z0-9][a-z0-9-]{0,63}$/`
    );
  }
  return clean;
}

function readOptionalJailedFile(rootDir, relPath) {
  try {
    return readJailedFile(rootDir, relPath);
  } catch (err) {
    if (err instanceof PathJailError) throw err;
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

function upsertProjectContextDeliverableIndex(rootDir, artifact) {
  const existing = readOptionalJailedFile(rootDir, PROJECT_CONTEXT_REL);
  const indexHeader = "## Deliverable Index";
  const entryLine = `- [${artifact.kind}/${artifact.slug}] ${artifact.title} (\`${artifact.blueprintRelpath}\` <-> \`${artifact.htmlRelpath}\`, capsule \`${artifact.capsuleId}\`, rev ${artifact.revision})`;
  const prefix = `- [${artifact.kind}/${artifact.slug}] `;

  let baseContent =
    existing ??
    [
      "# Project Context (`PROJECT_CONTEXT.md`)",
      `- **Project ID:** \`${artifact.projectId}\``,
      "- **Personas & Positioning:**",
      "- **Company Facts:**",
      "",
      indexHeader,
      "",
    ].join("\n");

  if (!baseContent.includes(indexHeader)) {
    baseContent = `${baseContent.trimEnd()}\n\n${indexHeader}\n`;
  }

  const lines = baseContent.split(/\r?\n/);
  const existingIdx = lines.findIndex((line) => line.startsWith(prefix));
  if (existingIdx !== -1) {
    lines[existingIdx] = entryLine;
  } else {
    const headerIdx = lines.findIndex((line) => line.trim() === indexHeader);
    lines.splice(headerIdx + 1, 0, entryLine);
  }
  writeJailedFile(rootDir, PROJECT_CONTEXT_REL, `${lines.join("\n").trimEnd()}\n`);
}

function scanDeliverableArtifacts(rootDir) {
  const deliverablesAbs = assertSafePath(rootDir, DELIVERABLES_ROOT_REL);
  if (!fs.existsSync(deliverablesAbs)) return [];
  const artifacts = [];
  const kindEntries = fs
    .readdirSync(deliverablesAbs, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const kindEntry of kindEntries) {
    if (kindEntry.isSymbolicLink()) {
      throw new PathJailError("SYMLINK_BLOCKED", `Symlink rejected in deliverables/: '${kindEntry.name}'`);
    }
    if (!kindEntry.isDirectory()) continue;
    const kindDirRel = `${DELIVERABLES_ROOT_REL}/${kindEntry.name}`;
    const kindDirAbs = assertSafePath(rootDir, kindDirRel);
    const slugEntries = fs
      .readdirSync(kindDirAbs, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const slugEntry of slugEntries) {
      if (slugEntry.isSymbolicLink()) {
        throw new PathJailError(
          "SYMLINK_BLOCKED",
          `Symlink rejected in ${kindDirRel}/: '${slugEntry.name}'`
        );
      }
      if (!slugEntry.isDirectory()) continue;
      const artifactRel = `${kindDirRel}/${slugEntry.name}/artifact.json`;
      const raw = readOptionalJailedFile(rootDir, artifactRel);
      if (!raw) continue;
      try {
        artifacts.push(JSON.parse(raw));
      } catch (err) {
        throw new PathJailError(
          "CORRUPT_CAPSULE_MANIFEST",
          `Invalid JSON in ${artifactRel}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
  return artifacts;
}

function buildTier2SpecTemplates(artifact, includeDataContract) {
  const sourcesText =
    artifact.sourceAttachmentIds.length > 0
      ? artifact.sourceAttachmentIds.join(", ")
      : "none";
  const blueprintStructure =
    artifact.kind === "deck"
      ? [
          `- **Storyboard Slides (\`SLD-01..N\`):**`,
          `  - \`SLD-01\` — Title & Core Thesis (${artifact.audience || "Executive Audience"})`,
        ].join("\n")
      : artifact.kind === "website"
        ? `- **Section Narrative Script (\`SEC-01..N\`):** Hero -> Proof -> Product -> Conversion`
        : `- **IA & Userflow DAG (\`SCR-01..N\`):** Core Screens + Overlay Nodes + Terminal Leaf Closure`;

  const specs = {
    "BLUEPRINT.md": [
      `# Blueprint (\`${artifact.kind}/${artifact.slug}\`)`,
      `- **Capsule ID:** \`${artifact.capsuleId}\``,
      `- **Kind:** \`${artifact.kind}\` | **Slug:** \`${artifact.slug}\` | **Title:** ${artifact.title}`,
      `- **Audience:** ${artifact.audience || "TBD"}`,
      `- **Goal:** ${artifact.goal || "TBD"}`,
      `- **Source Attachments:** ${sourcesText}`,
      blueprintStructure,
      "",
    ].join("\n"),
    "SURFACE_SPECS.md": [
      `# Surface Specs (\`${artifact.kind}/${artifact.slug}\`)`,
      `- **Capsule ID:** \`${artifact.capsuleId}\``,
      `- **Surfaces (\`SCR-*\` / \`SEC-*\` / \`SLD-*\`):**`,
      `- **L2.4 Media Slots (\`media-manifest.json\`):**`,
      `- **Speaker Notes / Copy:**`,
      "",
    ].join("\n"),
    ...(includeDataContract
      ? {
          "DATA_CONTRACT.md": [
            `# Data Contract (\`${artifact.kind}/${artifact.slug}\`)`,
            `- **Scope:** ${artifact.kind === "app" ? "FE_REQUIRED_VIEWMODEL_AND_ACTIONS_ONLY" : "CONDITIONAL_CHART_OR_FORM_DATASETS"}`,
            `- **Typed ViewModels / Datasets:**`,
            `- **Actions / Error Recovery:**`,
            "",
          ].join("\n"),
        }
      : {}),
    "CRAFT_AND_INTERACTION.md": [
      `# Craft & Interaction (\`${artifact.kind}/${artifact.slug}\`)`,
      `- **Capsule ID:** \`${artifact.capsuleId}\``,
      `- **Audience Creative Direction:**`,
      `- **Visual Thesis (Art Direction Brief <= 40 lines):**`,
      `- **3-Layer Kinetic Scene Map:** Layer 1 Environment (autonomous ambient motion) | Layer 2 Focal Subject (scale & kinetic restraint) | Layer 3 Interactive Surface`,
      `- **Per-Effect Craft Recipes:**`,
      `- **Rejected Clichés (>= 3 lazy defaults banned):**`,
      `- **2D / Canvas / WebGL2 / Three.js Motion & Shader Plan (Tier-1 Spine + Capsule Climax):**`,
      artifact.kind === "app"
        ? `- **Required Data Sub-States:** \`DEFAULT | LOADING | EMPTY | ERROR\``
        : `- **Transition & Reduced-Motion Guard:** \`prefers-reduced-motion\``,
      `- **Declarative Motion Contracts (\`data-cowok-motion\`, \`prefers-reduced-motion\`, \`@media print\` Reveal):**`,
      `- **Interactive Control Wiring (\`data-cowok-modal-open\`, \`tabs\`, \`pricing-toggle\`, \`hyperframes-scrubber\`):**`,
      `- **6-Class UX/Data Edge-Case Guards (\`E1..E6\`):**`,
      `- **Visual State Critique States:**`,
      "",
    ].join("\n"),
    "QA_AND_BINDING.md": [
      `# QA & 1:1:1 Binding (\`${artifact.kind}/${artifact.slug}\`)`,
      `- **Capsule ID:** \`${artifact.capsuleId}\` | **Revision:** \`${artifact.revision}\``,
      `- **1:1:1 Binding:** \`${artifact.blueprintRelpath}\` <-> \`${artifact.htmlRelpath}\` <-> \`${artifact.deckId ?? "pending-deck-id"}\``,
      `- **QC Checks (\`R34..R36\`, \`E3\`):** PENDING`,
      `- **Local Waivers:** none`,
      "",
    ].join("\n"),
  };
  return specs;
}

export function deDeliverableCapsule(args = {}, ctx = {}) {
  if (!ctx.rootDir || !fs.existsSync(ctx.rootDir)) {
    throw new PathJailError("ROOT_REQUIRED", "ctx.rootDir is required for de-deliverable-capsule");
  }
  const action = String(args.action ?? "").trim().toLowerCase();
  if (!["create", "list", "get", "bind_html"].includes(action)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported de-deliverable-capsule action '${action}'. Allowed: create, list, get, bind_html`
    );
  }

  if (action === "list") {
    const filterKind = args.kind ? normalizeDeliverableKind(args.kind, true) : null;
    const all = scanDeliverableArtifacts(ctx.rootDir);
    const capsules = filterKind ? all.filter((c) => c.kind === filterKind) : all;
    return {
      ok: true,
      tool: "de-deliverable-capsule",
      action: "list",
      count: capsules.length,
      capsules,
      hostUpgrade: resolveHostUpgrade("de-deliverable-capsule", ctx.env),
    };
  }

  if (action === "get") {
    let artifact = null;
    if (args.kind && args.slug) {
      const kind = normalizeDeliverableKind(args.kind, true);
      const slug = assertValidSlug(args.slug, "slug");
      const raw = readOptionalJailedFile(ctx.rootDir, `${DELIVERABLES_ROOT_REL}/${kind}/${slug}/artifact.json`);
      if (raw) artifact = JSON.parse(raw);
    } else if (args.capsuleId) {
      const targetId = assertNoShellInjection(String(args.capsuleId).trim(), "capsuleId");
      artifact = scanDeliverableArtifacts(ctx.rootDir).find((c) => c.capsuleId === targetId) ?? null;
    } else {
      throw new PathJailError("INVALID_PARAMS", "de-deliverable-capsule get requires (kind + slug) or capsuleId");
    }
    if (!artifact) {
      throw new PathJailError("CAPSULE_NOT_FOUND", "Deliverable capsule not found");
    }
    const capsuleDirRel = `${DELIVERABLES_ROOT_REL}/${artifact.kind}/${artifact.slug}`;
    const specFiles = [];
    const specs = {};
    for (const key of ["BLUEPRINT.md", "SURFACE_SPECS.md", "DATA_CONTRACT.md", "CRAFT_AND_INTERACTION.md", "QA_AND_BINDING.md"]) {
      const content = readOptionalJailedFile(ctx.rootDir, `${capsuleDirRel}/${key}`);
      if (content !== null) {
        specFiles.push(key);
        specs[key] = content;
      }
    }
    return {
      ok: true,
      tool: "de-deliverable-capsule",
      action: "get",
      capsule: artifact,
      specFiles,
      specs,
      hostUpgrade: resolveHostUpgrade("de-deliverable-capsule", ctx.env),
    };
  }

  if (action === "create") {
    const kind = normalizeDeliverableKind(args.kind, true);
    const slug = assertValidSlug(args.slug, "slug");
    const capsuleDirRel = `${DELIVERABLES_ROOT_REL}/${kind}/${slug}`;
    const artifactRel = `${capsuleDirRel}/artifact.json`;
    const existingRaw = readOptionalJailedFile(ctx.rootDir, artifactRel);
    if (existingRaw && !args.overwrite) {
      throw new PathJailError(
        "CAPSULE_ALREADY_EXISTS",
        `Deliverable capsule '${kind}/${slug}' already exists; pass overwrite: true or create a distinct slug`
      );
    }

    const htmlRelpath = String(args.htmlRelpath ?? `${slug}.html`).trim();
    assertSafePath(ctx.rootDir, htmlRelpath);
    const blueprintRelpath = `${capsuleDirRel}/BLUEPRINT.md`;
    const nowIso = new Date().toISOString();
    const capsuleId =
      typeof args.capsuleId === "string" && args.capsuleId.trim()
        ? assertNoShellInjection(args.capsuleId.trim(), "capsuleId")
        : `CAP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const artifact = {
      schemaVersion: "1.0.0",
      capsuleId,
      projectId: assertNoShellInjection(String(args.projectId ?? "current"), "projectId"),
      kind,
      slug,
      title: String(args.title ?? slug).trim() || slug,
      audience: String(args.audience ?? "").trim(),
      goal: String(args.goal ?? "").trim(),
      htmlRelpath,
      blueprintRelpath,
      deckId: args.deckId ? assertNoShellInjection(String(args.deckId).trim(), "deckId") : null,
      sessionId: args.sessionId ? assertNoShellInjection(String(args.sessionId).trim(), "sessionId") : null,
      sourceAttachmentIds: Array.isArray(args.sourceAttachmentIds)
        ? args.sourceAttachmentIds.map((s) => assertNoShellInjection(String(s), "sourceAttachmentId"))
        : [],
      inheritedBrandSha256: args.inheritedBrandSha256 ? String(args.inheritedBrandSha256).trim() : null,
      revision: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const includeDataContract = kind === "app" || Boolean(args.includeDataContract) || Boolean(args.hasCharts);
    const specs = buildTier2SpecTemplates(artifact, includeDataContract);
    const createdSpecs = [];
    for (const [fileName, content] of Object.entries(specs)) {
      writeJailedFile(ctx.rootDir, `${capsuleDirRel}/${fileName}`, content);
      createdSpecs.push(`${capsuleDirRel}/${fileName}`);
    }
    writeJailedFile(ctx.rootDir, artifactRel, JSON.stringify(artifact, null, 2) + "\n");
    upsertProjectContextDeliverableIndex(ctx.rootDir, artifact);

    return {
      ok: true,
      tool: "de-deliverable-capsule",
      action: "create",
      capsule: artifact,
      artifactRelpath: artifactRel,
      createdSpecs,
      projectContextUpdated: true,
      hostUpgrade: resolveHostUpgrade("de-deliverable-capsule", ctx.env),
    };
  }

  // action === "bind_html"
  let artifact = null;
  if (args.kind && args.slug) {
    const kind = normalizeDeliverableKind(args.kind, true);
    const slug = assertValidSlug(args.slug, "slug");
    const raw = readOptionalJailedFile(ctx.rootDir, `${DELIVERABLES_ROOT_REL}/${kind}/${slug}/artifact.json`);
    if (raw) artifact = JSON.parse(raw);
  } else if (args.capsuleId) {
    const targetId = assertNoShellInjection(String(args.capsuleId).trim(), "capsuleId");
    artifact = scanDeliverableArtifacts(ctx.rootDir).find((c) => c.capsuleId === targetId) ?? null;
  }
  if (!artifact) {
    throw new PathJailError("CAPSULE_NOT_FOUND", "Deliverable capsule not found for bind_html");
  }
  if (args.expectedRevision !== undefined && Number(args.expectedRevision) !== Number(artifact.revision)) {
    throw new PathJailError(
      "SPEC_REVISION_CONFLICT",
      `Capsule '${artifact.capsuleId}' revision conflict: expected ${args.expectedRevision}, actual ${artifact.revision}`
    );
  }
  const htmlRelpath = String(args.htmlRelpath ?? "").trim();
  if (!htmlRelpath) {
    throw new PathJailError("INVALID_PARAMS", "bind_html requires non-empty htmlRelpath");
  }
  assertSafePath(ctx.rootDir, htmlRelpath);

  const updated = {
    ...artifact,
    htmlRelpath,
    ...(args.deckId !== undefined
      ? { deckId: args.deckId === null ? null : assertNoShellInjection(String(args.deckId).trim(), "deckId") }
      : {}),
    ...(args.blueprintSpecRev !== undefined ? { blueprintSpecRev: Number(args.blueprintSpecRev) } : {}),
    revision: Number(artifact.revision) + 1,
    updatedAt: new Date().toISOString(),
  };

  const capsuleDirRel = `${DELIVERABLES_ROOT_REL}/${updated.kind}/${updated.slug}`;
  writeJailedFile(ctx.rootDir, `${capsuleDirRel}/artifact.json`, JSON.stringify(updated, null, 2) + "\n");

  const qaRel = `${capsuleDirRel}/QA_AND_BINDING.md`;
  const existingQa = readOptionalJailedFile(ctx.rootDir, qaRel) ?? `# QA & 1:1:1 Binding (\`${updated.kind}/${updated.slug}\`)\n`;
  const bindingLine = `- **1:1:1 Binding:** \`${updated.blueprintRelpath}\` <-> \`${updated.htmlRelpath}\` <-> \`${updated.deckId ?? "pending-deck-id"}\``;
  const qaLines = existingQa.split(/\r?\n/);
  const bindIdx = qaLines.findIndex((l) => l.startsWith("- **1:1:1 Binding:**"));
  if (bindIdx !== -1) {
    qaLines[bindIdx] = bindingLine;
  } else {
    qaLines.push(bindingLine);
  }
  const revLine = `- **Capsule ID:** \`${updated.capsuleId}\` | **Revision:** \`${updated.revision}\``;
  const revIdx = qaLines.findIndex((l) => l.startsWith("- **Capsule ID:**"));
  if (revIdx !== -1) {
    qaLines[revIdx] = revLine;
  } else {
    qaLines.splice(1, 0, revLine);
  }
  writeJailedFile(ctx.rootDir, qaRel, `${qaLines.join("\n").trimEnd()}\n`);
  upsertProjectContextDeliverableIndex(ctx.rootDir, updated);

  return {
    ok: true,
    tool: "de-deliverable-capsule",
    action: "bind_html",
    capsule: updated,
    qaRelpath: qaRel,
    projectContextUpdated: true,
    hostUpgrade: resolveHostUpgrade("de-deliverable-capsule", ctx.env),
  };
}

function normalizeAppliesTo(rawAppliesTo, fallback = "all") {
  const input = rawAppliesTo ?? fallback;
  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new PathJailError("INVALID_PARAMS", "appliesTo array must not be empty");
    }
    const normalized = [];
    for (const item of input) {
      const clean = String(item).trim().toLowerCase();
      if (!PATTERN_APPLIES_TO_MULTI.has(clean)) {
        throw new PathJailError(
          "INVALID_PARAMS",
          `Invalid appliesTo array element '${item}'. Allowed: app, website, deck`
        );
      }
      if (!normalized.includes(clean)) normalized.push(clean);
    }
    return normalized;
  }
  const clean = String(input).trim().toLowerCase();
  if (!PATTERN_APPLIES_TO_SINGLE.has(clean)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Invalid appliesTo '${String(input)}'. Allowed: all, app, website, deck, capsule`
    );
  }
  return clean;
}

function parsePatternLibraryMarkdown(raw) {
  const promoted = [];
  const collected = [];
  if (!raw) return { promoted, collected };

  let currentSection = null;
  let currentEntry = null;
  const flush = () => {
    if (!currentEntry || !currentSection) return;
    if (currentSection === "promoted") promoted.push(currentEntry);
    if (currentSection === "collected") collected.push(currentEntry);
    currentEntry = null;
  };

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === PROMOTED_HEADER) {
      flush();
      currentSection = "promoted";
      continue;
    }
    if (trimmed === COLLECTED_HEADER) {
      flush();
      currentSection = "collected";
      continue;
    }
    if (trimmed.startsWith("## ") && trimmed !== PROMOTED_HEADER && trimmed !== COLLECTED_HEADER) {
      flush();
      currentSection = null;
      continue;
    }
    // Support Rust single-line format too: `- [CONFIRMED] **Title** (`slug`) — category: `...` | scope: `...` | appliesTo: `...``
    const rustRowMatch = trimmed.match(/^-\s+\[(?:CONFIRMED|COLLECTED)\]\s+\*\*(.+?)\*\*\s+\(`([a-z0-9-]+)`\)\s+—\s*(.+)$/i);
    if (rustRowMatch && currentSection) {
      flush();
      const meta = rustRowMatch[3];
      const cat = meta.match(/category:\s*`([^`]+)`/i)?.[1] ?? "ux_pattern";
      const scope = meta.match(/scope:\s*`([^`]+)`/i)?.[1] ?? (currentSection === "promoted" ? "project" : "capsule");
      const rawApplies = meta.match(/appliesTo:\s*`([^`]+)`/i)?.[1] ?? "all";
      currentEntry = {
        patternSlug: rustRowMatch[2],
        title: rustRowMatch[1].trim(),
        status: currentSection === "promoted" ? "PROMOTED" : "COLLECTED",
        enforcement: currentSection === "promoted" ? "promoted" : "reference",
        kindCategory: cat.trim(),
        scopeType: scope.trim(),
        appliesTo: rawApplies.includes(",") ? rawApplies.split(",").map((s) => s.trim()).filter(Boolean) : rawApplies.trim(),
        sourceCapsuleSlug: null,
        specExcerpt: "",
      };
      continue;
    }
    const headingMatch = trimmed.match(/^###\s+`?([a-z0-9-]+)`?\s*(?:—|-)\s*(.+)$/);
    if (headingMatch && currentSection) {
      flush();
      currentEntry = {
        patternSlug: headingMatch[1],
        title: headingMatch[2].trim(),
        status: currentSection === "promoted" ? "PROMOTED" : "COLLECTED",
        enforcement: currentSection === "promoted" ? "promoted" : "reference",
        kindCategory: "ux_pattern",
        scopeType: currentSection === "promoted" ? "project" : "capsule",
        appliesTo: "all",
        sourceCapsuleSlug: null,
        specExcerpt: "",
      };
      continue;
    }
    if (currentEntry) {
      const catMatch = trimmed.match(/^- \*\*Kind Category:\*\*\s*`?([^`]+)`?/);
      if (catMatch) currentEntry.kindCategory = catMatch[1].trim();
      const scopeMatch = trimmed.match(/^- \*\*Scope:\*\*\s*`?([a-z]+)`?\s*\|\s*\*\*Applies To:\*\*\s*`?([^`]+)`?/);
      if (scopeMatch) {
        currentEntry.scopeType = scopeMatch[1].trim();
        const rawApplies = scopeMatch[2].trim();
        currentEntry.appliesTo = rawApplies.includes(",")
          ? rawApplies.split(",").map((s) => s.trim()).filter(Boolean)
          : rawApplies;
      }
      const srcMatch = trimmed.match(/^- \*\*Source Capsule:\*\*\s*`?([^`]+)`?/);
      if (srcMatch) {
        const val = srcMatch[1].trim();
        currentEntry.sourceCapsuleSlug = val === "none" ? null : val;
      }
      const excMatch = trimmed.match(/^- \*\*Spec Excerpt:\*\*\s*(.*)$/);
      if (excMatch) currentEntry.specExcerpt = excMatch[1].trim();
    }
  }
  flush();
  return { promoted, collected };
}

function formatPatternBlock(entry) {
  const appliesStr = Array.isArray(entry.appliesTo)
    ? entry.appliesTo.join(", ")
    : String(entry.appliesTo);
  const badge =
    entry.enforcement === "promoted"
      ? "`PROMOTED` (`MANDATORY`)"
      : "`COLLECTED` (`REFERENCE`)";
  return [
    `### \`${entry.patternSlug}\` — ${entry.title}`,
    `- **Status:** ${badge}`,
    `- **Kind Category:** \`${entry.kindCategory}\``,
    `- **Scope:** \`${entry.scopeType}\` | **Applies To:** \`${appliesStr}\``,
    `- **Source Capsule:** \`${entry.sourceCapsuleSlug ?? "none"}\``,
    `- **Spec Excerpt:** ${entry.specExcerpt || "n/a"}`,
  ].join("\n");
}

function renderPatternLibraryMarkdown(promoted, collected) {
  const lines = [
    "# Pattern Library (`PATTERN_LIBRARY.md`)",
    "> Tier-1 Pattern & FX Library. Auto-Collect writes strictly to `Collected Reference Library (Advisory)` (`Zero Auto-Promote`). Only explicit human promotion writes to `Promoted Standards (Mandatory)` with `applies_to` scope.",
    "",
    PROMOTED_HEADER,
    "",
    ...(promoted.length > 0 ? promoted.map(formatPatternBlock) : ["_No human-promoted mandatory patterns yet._"]),
    "",
    COLLECTED_HEADER,
    "",
    ...(collected.length > 0 ? collected.map(formatPatternBlock) : ["_No collected reference motifs yet._"]),
    "",
  ];
  return lines.join("\n");
}

export function dePromotePattern(args = {}, ctx = {}) {
  if (!ctx.rootDir || !fs.existsSync(ctx.rootDir)) {
    throw new PathJailError("ROOT_REQUIRED", "ctx.rootDir is required for de-promote-pattern");
  }
  const action = String(args.action ?? "").trim().toLowerCase();
  if (!["collect", "promote", "demote"].includes(action)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported de-promote-pattern action '${action}'. Allowed: collect, promote, demote`
    );
  }
  const patternSlug = assertValidSlug(args.patternSlug, "patternSlug");

  if (
    action === "collect" &&
    (String(args.enforcement ?? "").trim().toLowerCase() === "promoted" ||
      String(args.status ?? "").trim().toUpperCase() === "PROMOTED")
  ) {
    throw new PathJailError(
      "ZERO_AUTO_PROMOTE_VIOLATION",
      "Auto-collect cannot write PROMOTED / MANDATORY patterns; only explicit human promotion may write to Promoted Standards."
    );
  }

  const kindCategory = String(args.kindCategory ?? "ux_pattern").trim().toLowerCase();
  if (!PATTERN_KIND_CATEGORIES.has(kindCategory)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported kindCategory '${kindCategory}'. Allowed: ${Array.from(PATTERN_KIND_CATEGORIES).join(", ")}`
    );
  }

  const appliesTo = normalizeAppliesTo(
    args.appliesTo ?? args.applies_to,
    action === "collect" ? "all" : "all"
  );
  const inferredScope =
    appliesTo === "capsule"
      ? "capsule"
      : appliesTo === "all"
        ? "project"
        : "kind";
  const scopeType = String(args.scopeType ?? args.scope_type ?? inferredScope).trim().toLowerCase();
  if (!PATTERN_SCOPE_TYPES.has(scopeType)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Unsupported scopeType '${scopeType}'. Allowed: ${Array.from(PATTERN_SCOPE_TYPES).join(", ")}`
    );
  }

  const existingRaw = readOptionalJailedFile(ctx.rootDir, PATTERN_LIBRARY_REL);
  const { promoted, collected } = parsePatternLibraryMarkdown(existingRaw);

  const existingPromoted = promoted.find((e) => e.patternSlug === patternSlug);
  const existingCollected = collected.find((e) => e.patternSlug === patternSlug);
  const title =
    String(args.title ?? existingPromoted?.title ?? existingCollected?.title ?? patternSlug).trim() ||
    patternSlug;
  const sourceCapsuleSlug = args.sourceCapsuleSlug
    ? assertValidSlug(args.sourceCapsuleSlug, "sourceCapsuleSlug")
    : existingPromoted?.sourceCapsuleSlug ?? existingCollected?.sourceCapsuleSlug ?? null;
  const specExcerpt = String(
    args.specExcerpt ?? existingPromoted?.specExcerpt ?? existingCollected?.specExcerpt ?? ""
  ).trim();

  let resultingEntry = null;
  let nextPromoted = [...promoted];
  let nextCollected = [...collected];

  if (action === "collect") {
    resultingEntry = {
      patternSlug,
      title,
      status: "COLLECTED",
      enforcement: "reference",
      kindCategory,
      scopeType: args.scopeType ? scopeType : "capsule",
      appliesTo,
      sourceCapsuleSlug,
      specExcerpt,
    };
    // Zero Auto-Promote: collect ALWAYS writes only to Collected Reference Library
    // and never alters Promoted Standards.
    if (!nextPromoted.some((e) => e.patternSlug === patternSlug)) {
      nextCollected = [
        ...nextCollected.filter((e) => e.patternSlug !== patternSlug),
        resultingEntry,
      ];
    } else {
      resultingEntry = nextPromoted.find((e) => e.patternSlug === patternSlug);
    }
  } else if (action === "promote") {
    resultingEntry = {
      patternSlug,
      title,
      status: "PROMOTED",
      enforcement: "promoted",
      kindCategory,
      scopeType,
      appliesTo,
      sourceCapsuleSlug,
      specExcerpt,
    };
    nextCollected = nextCollected.filter((e) => e.patternSlug !== patternSlug);
    nextPromoted = [
      ...nextPromoted.filter((e) => e.patternSlug !== patternSlug),
      resultingEntry,
    ];
  } else {
    // demote
    const targetEnforcement = String(args.targetEnforcement ?? "reference").trim().toLowerCase();
    const prev = nextPromoted.find((e) => e.patternSlug === patternSlug) ?? existingCollected;
    nextPromoted = nextPromoted.filter((e) => e.patternSlug !== patternSlug);
    if (targetEnforcement === "remove") {
      nextCollected = nextCollected.filter((e) => e.patternSlug !== patternSlug);
      resultingEntry = {
        patternSlug,
        title: prev?.title ?? title,
        status: "REMOVED",
        enforcement: "removed",
        kindCategory: prev?.kindCategory ?? kindCategory,
        scopeType: prev?.scopeType ?? scopeType,
        appliesTo: prev?.appliesTo ?? appliesTo,
        sourceCapsuleSlug: prev?.sourceCapsuleSlug ?? sourceCapsuleSlug,
        specExcerpt: prev?.specExcerpt ?? specExcerpt,
      };
    } else {
      resultingEntry = {
        patternSlug,
        title: prev?.title ?? title,
        status: "COLLECTED",
        enforcement: "reference",
        kindCategory: prev?.kindCategory ?? kindCategory,
        scopeType: "capsule",
        appliesTo: prev?.appliesTo ?? appliesTo,
        sourceCapsuleSlug: prev?.sourceCapsuleSlug ?? sourceCapsuleSlug,
        specExcerpt: prev?.specExcerpt ?? specExcerpt,
      };
      nextCollected = [
        ...nextCollected.filter((e) => e.patternSlug !== patternSlug),
        resultingEntry,
      ];
    }
  }

  writeJailedFile(
    ctx.rootDir,
    PATTERN_LIBRARY_REL,
    renderPatternLibraryMarkdown(nextPromoted, nextCollected)
  );

  return {
    ok: true,
    tool: "de-promote-pattern",
    action,
    patternSlug,
    entry: resultingEntry,
    promotedCount: nextPromoted.length,
    collectedCount: nextCollected.length,
    patternLibraryPath: PATTERN_LIBRARY_REL,
    hostUpgrade: resolveHostUpgrade("de-promote-pattern", ctx.env),
  };
}

export {
  detect3dAndRuntime,
  initDesignLoop,
  prepMediaManifest,
  recordDesignLoopIteration,
  servePreview,
};

function sanitizeSafeDomId(rawId, fallback = "scaffold") {
  const clean = String(rawId ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-");
  return clean.length > 0 ? clean.slice(0, 64) : fallback;
}

const CHART_KINDS = new Set(["bar", "comparison", "telemetry"]);
const CHART_VIEWS = new Set(["overview", "matrix"]);
const DIAGRAM_KINDS = new Set(["architecture", "flow", "optical-cross-section"]);

function toStrictFiniteNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function deChartScaffold(args = {}, ctx = {}) {
  const id = sanitizeSafeDomId(args.id, "chart-scaffold");
  const rawTitle = String(args.title ?? "Metric Comparison").trim() || "Metric Comparison";
  const rawSubtitle = typeof args.subtitle === "string" ? args.subtitle.trim() : "";
  const rawUnit = typeof args.unit === "string" ? args.unit.trim() : "";
  const rawKind = String(args.kind ?? args.chartType ?? "bar").trim().toLowerCase();
  const kind = CHART_KINDS.has(rawKind) ? rawKind : "bar";
  const rawView = String(args.viewMode ?? "overview").trim().toLowerCase();
  const viewMode = CHART_VIEWS.has(rawView) ? rawView : "overview";
  const rawAriaLabel =
    typeof args.ariaLabel === "string" && args.ariaLabel.trim()
      ? args.ariaLabel.trim()
      : `${rawTitle} (${kind} chart)`;

  const rawItems =
    args.items !== undefined
      ? args.items
      : args.series !== undefined
        ? args.series
        : [
            { id: "primary", label: "Primary", value: 78, target: 70, spotlight: true },
            { id: "baseline", label: "Baseline", value: 52, target: 70 },
          ];
  const itemsList = Array.isArray(rawItems) ? rawItems : [];

  const normalized = itemsList.map((entry, idx) => {
    const isNum = typeof entry === "number";
    const obj = entry && typeof entry === "object" ? entry : {};
    const rowId = sanitizeSafeDomId(isNum ? `row-${idx + 1}` : (obj.id ?? `row-${idx + 1}`), `row-${idx + 1}`);
    const label = isNum ? `Series ${idx + 1}` : String(obj.label ?? `Series ${idx + 1}`).trim() || `Series ${idx + 1}`;
    const rawVal = isNum ? entry : obj.value;
    const value = toStrictFiniteNumber(rawVal) ?? 0;
    const targetVal = !isNum ? toStrictFiniteNumber(obj.target) : null;
    const itemUnit = !isNum && typeof obj.unit === "string" && obj.unit.trim() ? obj.unit.trim() : rawUnit;
    const note = !isNum && typeof obj.note === "string" ? obj.note.trim() : "";
    const flaggedSpotlight = !isNum && Boolean(obj.spotlight);
    return { rowId, label, value, target: targetVal, unit: itemUnit, note, flaggedSpotlight };
  });

  const requestedSpotlight =
    typeof args.spotlightId === "string" && args.spotlightId.trim()
      ? sanitizeSafeDomId(args.spotlightId, "")
      : normalized.find((item) => item.flaggedSpotlight)?.rowId ?? null;
  const spotlightActive = Boolean(requestedSpotlight && normalized.some((n) => n.rowId === requestedSpotlight));

  const maxVal = Math.max(
    1,
    ...normalized.map((n) => Math.max(Math.abs(n.value), n.target !== null ? Math.abs(n.target) : 0))
  );

  const safeId = escapeAttrValue(id);
  const safeTitle = escapeHtml(rawTitle);
  const safeSubtitle = escapeHtml(rawSubtitle);
  const safeUnit = escapeHtml(rawUnit);
  const safeAria = escapeAttrValue(rawAriaLabel);

  const svgWidth = 640;
  const padX = 24;
  const labelColW = 168;
  const valueColW = 92;
  const trackW = Math.max(120, svgWidth - padX * 2 - labelColW - valueColW);
  const rowH = 38;
  const topPad = 18;
  const svgHeight = Math.max(110, topPad * 2 + Math.max(1, normalized.length) * rowH);

  const barGroups = normalized
    .map((item, idx) => {
      const y = topPad + idx * rowH;
      const barY = y + 8;
      const barH = 18;
      const barX = padX + labelColW;
      const isNegative = item.value < 0;
      const w = Math.max(2, Math.round((Math.abs(item.value) / maxVal) * trackW));
      const isSpotlight = spotlightActive ? item.rowId === requestedSpotlight : false;
      const isMuted = spotlightActive && !isSpotlight;
      const barFill = isMuted
        ? "var(--border-default, var(--border-subtle))"
        : isNegative
          ? "var(--text-muted, var(--accent, var(--action-primary)))"
          : "var(--accent, var(--action-primary))";
      const barOpacity = isMuted ? "0.45" : isNegative ? "0.8" : "1";
      const textFill = isMuted ? "var(--text-muted, var(--text-primary))" : "var(--text-primary)";
      const safeRowId = escapeAttrValue(item.rowId);
      const safeLabel = escapeHtml(item.label.length > 22 ? `${item.label.slice(0, 21)}…` : item.label);
      const formattedVal = escapeHtml(
        `${item.value}${item.unit ? ` ${item.unit}` : ""}`
      );
      const targetLine =
        item.target !== null && item.target >= 0
          ? `<line x1="${barX + Math.round((Math.min(maxVal, item.target) / maxVal) * trackW)}" y1="${barY - 3}" x2="${barX + Math.round((Math.min(maxVal, item.target) / maxVal) * trackW)}" y2="${barY + barH + 3}" stroke="var(--text-primary)" stroke-width="1.5" stroke-dasharray="3 2" />`
          : "";
      return [
        `<g data-ff-role="data-datum" data-row-id="${safeRowId}" data-spotlight="${isSpotlight ? "true" : "false"}" data-muted="${isMuted ? "true" : "false"}" data-negative="${isNegative ? "true" : "false"}">`,
        `  <text x="${padX}" y="${barY + 13}" fill="${textFill}" font-size="13" font-weight="${isSpotlight ? "600" : "500"}">${safeLabel}</text>`,
        `  <rect x="${barX}" y="${barY}" width="${trackW}" height="${barH}" rx="6" fill="var(--bg-workspace, var(--bg-surface))" stroke="var(--border-default, var(--border-subtle))" stroke-width="1" />`,
        `  <rect x="${barX}" y="${barY}" width="${w}" height="${barH}" rx="6" fill="${barFill}" opacity="${barOpacity}" />`,
        ...(targetLine ? [`  ${targetLine}`] : []),
        `  <text x="${barX + trackW + 12}" y="${barY + 13}" fill="${textFill}" font-size="13" font-weight="600" style="font-variant-numeric: tabular-nums;">${formattedVal}</text>`,
        `</g>`,
      ].join("\n");
    })
    .join("\n");

  const svg = [
    `<svg viewBox="0 0 ${svgWidth} ${svgHeight}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${safeAria}" style="display:block;width:100%;height:auto;">`,
    `  <title>${safeTitle}</title>`,
    `  <desc>${escapeHtml(`${kind} visualization with ${normalized.length} data item(s)${rawUnit ? ` in ${rawUnit}` : ""}`)}</desc>`,
    normalized.length > 0
      ? barGroups
      : `  <text x="50%" y="50%" text-anchor="middle" fill="var(--text-muted, var(--text-primary))" font-size="14">No data rows available</text>`,
    `</svg>`,
  ].join("\n");

  const matrixRows = normalized
    .map((item) => {
      const isSpotlight = spotlightActive ? item.rowId === requestedSpotlight : false;
      const isMuted = spotlightActive && !isSpotlight;
      const safeRowId = escapeAttrValue(item.rowId);
      const valText = escapeHtml(`${item.value}${item.unit ? ` ${item.unit}` : ""}`);
      const targetText = item.target !== null ? escapeHtml(`${item.target}${item.unit ? ` ${item.unit}` : ""}`) : "—";
      const noteText = item.note ? escapeHtml(item.note) : "—";
      return [
        `<tr data-ff-role="data-datum" data-row-id="${safeRowId}" data-spotlight="${isSpotlight ? "true" : "false"}" data-muted="${isMuted ? "true" : "false"}" style="border-top:1px solid var(--border-default, var(--border-subtle));opacity:${isMuted ? "0.65" : "1"};">`,
        `  <td style="padding:8px 10px;font-weight:${isSpotlight ? "600" : "500"};">${escapeHtml(item.label)}</td>`,
        `  <td style="padding:8px 10px;text-align:right;font-variant-numeric:tabular-nums;">${valText}</td>`,
        `  <td style="padding:8px 10px;text-align:right;font-variant-numeric:tabular-nums;">${targetText}</td>`,
        `  <td style="padding:8px 10px;color:var(--text-muted, var(--text-primary));">${noteText}</td>`,
        `</tr>`,
      ].join("\n");
    })
    .join("\n");

  const html = [
    `<section data-ff-id="${safeId}" data-ff-role="chart-panel" data-chart-kind="${escapeAttrValue(kind)}" data-chart-view="${escapeAttrValue(viewMode)}" data-available-views="overview|matrix" style="background:var(--bg-surface);color:var(--text-primary);border:1px solid var(--border-default, var(--border-subtle));border-radius:14px;padding:20px;font-variant-numeric:tabular-nums;">`,
    `  <header style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">`,
    `    <div>`,
    `      <h3 data-ff-role="action-title" style="margin:0;font-size:16px;font-weight:600;color:var(--text-primary);">${safeTitle}${safeUnit ? ` <span style="font-size:12px;color:var(--text-muted, var(--text-primary));font-weight:500;">(${safeUnit})</span>` : ""}</h3>`,
    ...(safeSubtitle ? [`      <p style="margin:4px 0 0 0;font-size:13px;color:var(--text-muted, var(--text-primary));">${safeSubtitle}</p>`] : []),
    `    </div>`,
    `    <div role="tablist" aria-label="Chart view mode" style="display:inline-flex;gap:4px;padding:3px;border-radius:10px;border:1px solid var(--border-default, var(--border-subtle));background:var(--bg-workspace, var(--bg-surface));">`,
    `      <button type="button" role="tab" data-chart-view-tab="overview" aria-selected="${viewMode === "overview" ? "true" : "false"}" style="min-height:40px;padding:6px 12px;border-radius:7px;border:none;cursor:pointer;background:${viewMode === "overview" ? "var(--accent, var(--action-primary))" : "transparent"};color:${viewMode === "overview" ? "var(--action-primary-fg, var(--bg-surface))" : "var(--text-primary)"};font-size:12px;font-weight:600;">Overview</button>`,
    `      <button type="button" role="tab" data-chart-view-tab="matrix" aria-selected="${viewMode === "matrix" ? "true" : "false"}" style="min-height:40px;padding:6px 12px;border-radius:7px;border:none;cursor:pointer;background:${viewMode === "matrix" ? "var(--accent, var(--action-primary))" : "transparent"};color:${viewMode === "matrix" ? "var(--action-primary-fg, var(--bg-surface))" : "var(--text-primary)"};font-size:12px;font-weight:600;">Matrix</button>`,
    `    </div>`,
    `  </header>`,
    `  <div data-chart-panel="overview"${viewMode === "overview" ? "" : " hidden"} style="border-radius:8px;border:1px solid var(--border-default, var(--border-subtle));padding:12px;background:var(--bg-surface);">`,
    svg,
    `  </div>`,
    `  <div data-chart-panel="matrix"${viewMode === "matrix" ? "" : " hidden"} style="border-radius:8px;border:1px solid var(--border-default, var(--border-subtle));overflow-x:auto;background:var(--bg-surface);">`,
    `    <table style="width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums;">`,
    `      <thead><tr style="text-align:left;color:var(--text-muted, var(--text-primary));"><th style="padding:8px 10px;">Item</th><th style="padding:8px 10px;text-align:right;">Value</th><th style="padding:8px 10px;text-align:right;">Target</th><th style="padding:8px 10px;">Note</th></tr></thead>`,
    `      <tbody>${matrixRows}</tbody>`,
    `    </table>`,
    `  </div>`,
    `</section>`,
  ].join("\n");

  if (args.outputPath && ctx.rootDir) {
    writeJailedFile(ctx.rootDir, args.outputPath, html);
  }

  return {
    ok: true,
    tool: "de-chart-scaffold",
    id,
    title: rawTitle,
    kind,
    viewMode,
    spotlightId: spotlightActive ? requestedSpotlight : null,
    itemCount: normalized.length,
    html,
    svg,
    hostUpgrade: resolveHostUpgrade("de-chart-scaffold", ctx.env),
  };
}

export function deDiagramScaffold(args = {}, ctx = {}) {
  const id = sanitizeSafeDomId(args.id, "diagram-scaffold");
  const rawTitle = String(args.title ?? "System Architecture Diagram").trim() || "System Architecture Diagram";
  const rawKind = String(args.kind ?? "architecture").trim().toLowerCase();
  const kind = DIAGRAM_KINDS.has(rawKind) ? rawKind : "architecture";
  const direction = String(args.direction ?? "LR").trim().toUpperCase() === "TB" ? "TB" : "LR";
  const rawAriaLabel =
    typeof args.ariaLabel === "string" && args.ariaLabel.trim()
      ? args.ariaLabel.trim()
      : `${rawTitle} (${kind} diagram)`;

  const rawNodes =
    args.nodes !== undefined
      ? args.nodes
      : [
          { id: "ingest", label: "Input Layer", sublabel: "Validated Spec" },
          { id: "core", label: "Processing Engine", sublabel: "Deterministic Core", highlight: true },
          { id: "emit", label: "Rendered Surface", sublabel: "Accessible Output" },
        ];
  const nodesList = (Array.isArray(rawNodes) ? rawNodes : []).filter((n) => n && typeof n === "object");
  const rawEdges =
    args.edges !== undefined
      ? args.edges
      : nodesList.length >= 2
        ? nodesList.slice(0, -1).map((n, i) => ({
            from: sanitizeSafeDomId(n?.id, `node-${i + 1}`),
            to: sanitizeSafeDomId(nodesList[i + 1]?.id, `node-${i + 2}`),
            label: "flow",
          }))
        : [];

  const edgesList = (Array.isArray(rawEdges) ? rawEdges : []).filter((e) => e && typeof e === "object");

  const pad = 28;
  const gapX = 68;
  const gapY = 64;
  const maxCols = direction === "LR" ? 4 : 1;

  const laidOutNodes = nodesList.map((rawNode, idx) => {
    const nodeId = sanitizeSafeDomId(rawNode?.id, `node-${idx + 1}`);
    const label = String(rawNode?.label ?? nodeId).trim() || nodeId;
    const sublabel = typeof rawNode?.sublabel === "string" ? rawNode.sublabel.trim() : "";
    const lane = typeof rawNode?.lane === "string" ? rawNode.lane.trim() : "";
    const highlight = Boolean(rawNode?.highlight);
    const maxChars = Math.max(label.length, sublabel.length);
    const parsedWidth = toStrictFiniteNumber(rawNode?.width);
    const parsedHeight = toStrictFiniteNumber(rawNode?.height);
    const width = parsedWidth !== null
      ? Math.max(120, parsedWidth)
      : Math.max(172, Math.min(300, maxChars * 8 + 44));
    const height = parsedHeight !== null
      ? Math.max(56, parsedHeight)
      : sublabel
        ? 68
        : 56;
    return {
      nodeId,
      label,
      sublabel,
      lane,
      highlight,
      width,
      height,
      explicitX: toStrictFiniteNumber(rawNode?.x),
      explicitY: toStrictFiniteNumber(rawNode?.y),
      x: 0,
      y: 0,
    };
  });

  if (direction === "LR") {
    let cursorX = pad;
    let cursorY = pad;
    let rowMaxH = 0;
    for (let i = 0; i < laidOutNodes.length; i += 1) {
      const n = laidOutNodes[i];
      if (i > 0 && i % maxCols === 0) {
        cursorX = pad;
        cursorY += rowMaxH + gapY;
        rowMaxH = 0;
      }
      n.x = n.explicitX ?? cursorX;
      n.y = n.explicitY ?? cursorY;
      cursorX = n.x + n.width + gapX;
      rowMaxH = Math.max(rowMaxH, n.height);
    }
  } else {
    const maxW = Math.max(180, ...laidOutNodes.map((n) => n.width));
    let cursorY = pad;
    for (const n of laidOutNodes) {
      n.x = n.explicitX ?? pad + Math.round((maxW - n.width) / 2);
      n.y = n.explicitY ?? cursorY;
      cursorY = n.y + n.height + gapY;
    }
  }

  const nodeById = new Map(laidOutNodes.map((n) => [n.nodeId, n]));
  const maxRight = Math.max(320, ...laidOutNodes.map((n) => n.x + n.width + pad));
  const maxBottom = Math.max(160, ...laidOutNodes.map((n) => n.y + n.height + pad));
  const markerId = `${sanitizeSafeDomId(id, "diagram")}-arrow`;

  const edgeSvgs = edgesList
    .map((rawEdge) => {
      const fromId = sanitizeSafeDomId(rawEdge?.from, "");
      const toId = sanitizeSafeDomId(rawEdge?.to, "");
      const src = nodeById.get(fromId);
      const dst = nodeById.get(toId);
      if (!src || !dst) return "";
      let x1;
      let y1;
      let x2;
      let y2;
      if (direction === "LR" && dst.x >= src.x + src.width * 0.5) {
        x1 = src.x + src.width;
        y1 = src.y + src.height / 2;
        x2 = dst.x;
        y2 = dst.y + dst.height / 2;
      } else {
        x1 = src.x + src.width / 2;
        y1 = src.y + src.height;
        x2 = dst.x + dst.width / 2;
        y2 = dst.y;
      }
      const midX = Math.round((x1 + x2) / 2);
      const midY = Math.round((y1 + y2) / 2);
      const stroke = rawEdge?.highlight ? "var(--accent, var(--action-primary))" : "var(--text-muted, var(--border-default))";
      const dash = rawEdge?.dashed ? ' stroke-dasharray="5 4"' : "";
      const edgeLabel = typeof rawEdge?.label === "string" ? rawEdge.label.trim() : "";
      const safeEdgeLabel = escapeHtml(edgeLabel);
      const pillW = Math.max(44, edgeLabel.length * 7 + 16);
      return [
        `<g class="dc-diagram-edge">`,
        `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.75"${dash} marker-end="url(#${escapeAttrValue(markerId)})" />`,
        ...(edgeLabel
          ? [
              `  <rect x="${midX - Math.round(pillW / 2)}" y="${midY - 11}" width="${pillW}" height="22" rx="6" fill="var(--bg-surface)" stroke="var(--border-default, var(--border-subtle))" stroke-width="1" />`,
              `  <text x="${midX}" y="${midY + 4}" text-anchor="middle" fill="var(--text-primary)" font-size="11">${safeEdgeLabel}</text>`,
            ]
          : []),
        `</g>`,
      ].join("\n");
    })
    .filter(Boolean)
    .join("\n");

  const nodeSvgs = laidOutNodes
    .map((n) => {
      const stroke = n.highlight ? "var(--accent, var(--action-primary))" : "var(--border-default, var(--border-subtle))";
      const strokeW = n.highlight ? "2" : "1.5";
      const cx = Math.round(n.x + n.width / 2);
      const titleY = n.sublabel ? n.y + 26 : n.y + Math.round(n.height / 2) + 5;
      return [
        `<g class="dc-diagram-node" data-node-id="${escapeAttrValue(n.nodeId)}">`,
        `  <rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="var(--bg-surface)" stroke="${stroke}" stroke-width="${strokeW}" />`,
        `  <text x="${cx}" y="${titleY}" text-anchor="middle" fill="var(--text-primary)" font-size="13" font-weight="600">${escapeHtml(n.label)}</text>`,
        ...(n.sublabel
          ? [`  <text x="${cx}" y="${n.y + 46}" text-anchor="middle" fill="var(--text-muted, var(--text-primary))" font-size="11">${escapeHtml(n.sublabel)}</text>`]
          : []),
        `</g>`,
      ].join("\n");
    })
    .join("\n");

  const rawLegend = Array.isArray(args.legend ?? args.captions)
    ? (args.legend ?? args.captions)
    : [
        { label: "Primary Flow / Highlight", tone: "accent" },
        { label: "Subsystem Node", tone: "neutral" },
      ];
  const legendItems = rawLegend.map((entry) =>
    typeof entry === "string"
      ? { label: entry.trim(), tone: "neutral" }
      : { label: String(entry?.label ?? "").trim(), tone: String(entry?.tone ?? "neutral").trim() }
  ).filter((e) => e.label.length > 0);

  const safeId = escapeAttrValue(id);
  const safeTitle = escapeHtml(rawTitle);
  const safeAria = escapeAttrValue(rawAriaLabel);

  const svg = [
    `<svg viewBox="0 0 ${maxRight} ${maxBottom}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${safeAria}" style="display:block;width:100%;height:auto;">`,
    `  <title>${safeTitle}</title>`,
    `  <desc>${escapeHtml(`${kind} diagram (${direction}) with ${laidOutNodes.length} nodes and ${edgesList.length} edges`)}</desc>`,
    `  <defs>`,
    `    <marker id="${escapeAttrValue(markerId)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--accent, var(--text-primary))" />`,
    `    </marker>`,
    `  </defs>`,
    edgeSvgs,
    nodeSvgs,
    `</svg>`,
  ].join("\n");

  const legendHtml = legendItems
    .map((item) => {
      const dotColor = item.tone === "accent" ? "var(--accent, var(--action-primary))" : "var(--border-default, var(--border-subtle))";
      return `<li style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted, var(--text-primary));"><span aria-hidden="true" style="width:10px;height:10px;border-radius:999px;background:${dotColor};display:inline-block;"></span>${escapeHtml(item.label)}</li>`;
    })
    .join("");

  const html = [
    `<figure data-ff-id="${safeId}" data-diagram-kind="${escapeAttrValue(kind)}" data-diagram-direction="${escapeAttrValue(direction)}" style="margin:0;background:var(--bg-surface);color:var(--text-primary);border:1px solid var(--border-default, var(--border-subtle));border-radius:14px;padding:20px;">`,
    `  <div style="font-size:15px;font-weight:600;margin-bottom:12px;color:var(--text-primary);">${safeTitle}</div>`,
    `  <div style="border-radius:8px;border:1px solid var(--border-default, var(--border-subtle));padding:12px;background:var(--bg-workspace, var(--bg-surface));overflow-x:auto;">`,
    svg,
    `  </div>`,
    ...(legendItems.length > 0
      ? [`  <figcaption style="margin-top:12px;"><ul style="list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:14px;">${legendHtml}</ul></figcaption>`]
      : []),
    `</figure>`,
  ].join("\n");

  if (args.outputPath && ctx.rootDir) {
    writeJailedFile(ctx.rootDir, args.outputPath, html);
  }

  return {
    ok: true,
    tool: "de-diagram-scaffold",
    id,
    title: rawTitle,
    kind,
    direction,
    nodeCount: laidOutNodes.length,
    edgeCount: edgesList.length,
    html,
    svg,
    hostUpgrade: resolveHostUpgrade("de-diagram-scaffold", ctx.env),
  };
}

export function deDesignSystemAudit(rawArgs = {}, ctx = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const slug = String(args.slug ?? "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new PathJailError(
      "INVALID_PARAMS",
      `Invalid design system slug '${slug}': expected lowercase ^[a-z0-9-]+$`,
    );
  }
  const indexData = readCatalogJson(CATALOG_FILE_ALLOWLIST["design-systems"]);
  const entry = (indexData.items ?? []).find((it) => it.slug === slug);
  if (!entry) {
    throw new PathJailError("INVALID_PARAMS", `Unknown design system slug '${slug}'`);
  }

  let html = typeof args.html === "string" ? args.html : "";
  if (!html && typeof args.htmlPath === "string" && ctx.rootDir) {
    html = readJailedFile(ctx.rootDir, args.htmlPath);
  }
  if (!html.trim()) {
    throw new PathJailError("INVALID_PARAMS", "Either 'html' or 'htmlPath' with non-empty content is required.");
  }

  const lower = html.toLowerCase();
  const findings = [];
  let passedChecks = 0;
  let totalChecks = 0;

  // 1. Palette alignment
  totalChecks += 1;
  const keyHexes = [
    entry.palette?.primaryHex,
    entry.palette?.backgroundHex,
    entry.palette?.surfaceHex,
    entry.palette?.textHex,
    entry.palette?.accentHex,
  ]
    .filter(Boolean)
    .map((h) => String(h).toLowerCase());
  const hasCssVars = /--bg-(?:surface|canvas|workspace)|--action-primary|--text-primary/.test(lower);
  const matchedHexes = keyHexes.filter((h) => lower.includes(h));
  if (matchedHexes.length > 0 || hasCssVars) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-01-PALETTE",
      severity: "warning",
      detail: `Expected palette tokens or ${entry.title} hex anchors (${keyHexes.slice(0, 3).join(", ")}) in output CSS/HTML.`,
      hint: `Bind --bg-canvas / --bg-surface / --action-primary or align hex anchors for ${entry.title}.`,
    });
  }

  // 2. Typography family alignment
  totalChecks += 1;
  const headingPrimary = String(entry.typography?.headingFont || "")
    .split(",")[0]
    .replace(/['"]/g, "")
    .trim()
    .toLowerCase();
  const bodyPrimary = String(entry.typography?.bodyFont || "")
    .split(",")[0]
    .replace(/['"]/g, "")
    .trim()
    .toLowerCase();
  const hasTypographyMatch =
    (headingPrimary && lower.includes(headingPrimary)) ||
    (bodyPrimary && lower.includes(bodyPrimary)) ||
    /--font-(?:heading|sans|body)/.test(lower);
  if (hasTypographyMatch) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-02-TYPOGRAPHY",
      severity: "warning",
      detail: `Expected typography reference for '${entry.typography?.headingFont}' or semantic --font-sans tokens.`,
      hint: `Apply '${entry.typography?.headingFont}' / '${entry.typography?.bodyFont}' or map --font-heading / --font-sans.`,
    });
  }

  // 3. No Tailwind dark: or raw lorem placeholders (Design-System craft floor)
  totalChecks += 1;
  const hasForbiddenSlop = /lorem\s+ipsum|placeholder\s+text|\bdark:[a-z0-9-]+/.test(lower);
  if (!hasForbiddenSlop) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-03-ANTI-SLOP",
      severity: "error",
      detail: "Detected placeholder copy or Tailwind 'dark:' class overriding semantic CSS custom properties.",
      hint: "Replace 'dark:' utilities with [data-theme] semantic variables and authentic domain content.",
    });
  }

  // 4. Semantic landmark & heading hierarchy check
  totalChecks += 1;
  const hasLandmarks = /<(?:main|header|section|nav|article)\b/.test(lower);
  const hasHeading = /<h[1-6]\b/.test(lower);
  if (hasLandmarks && hasHeading) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-04-STRUCTURE",
      severity: "warning",
      detail: "Missing semantic HTML landmark containers (<main>, <section>) or heading hierarchy (<h1>..<h6>).",
      hint: "Wrap primary content bands in semantic landmarks with a clear heading hierarchy.",
    });
  }

  // 5. Spacing, radius & elevation token alignment
  totalChecks += 1;
  const hasSpacingOrRadius = /--radius-|--space-|\bborder-radius\s*:|\bpadding\s*:|\bgap\s*:/.test(lower);
  if (hasSpacingOrRadius) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-05-SPACING-RADIUS",
      severity: "warning",
      detail: "Expected spacing, padding/gap, or border-radius token discipline matching catalog scale.",
      hint: "Use --space-* / --radius-* custom properties or explicit padding/gap and border-radius rules.",
    });
  }

  // 6. Do/Don't rule guard evaluation
  totalChecks += 1;
  const dontsBlob = (entry.donts ?? []).join(" ").toLowerCase();
  const negClausesBlob = [
    dontsBlob,
    ...(entry.dos ?? []).map((s) => s.toLowerCase()),
  ].join(" ");
  const dontViolations = [];
  if (/(?:never|avoid|don't|no)\s+[^.;]*\bshadows?/.test(negClausesBlob) && /\bbox-shadow\s*:/.test(lower)) {
    dontViolations.push("box-shadow used where catalog rule forbids heavy shadows");
  }
  if (/gradients?/.test(dontsBlob) && /(?:linear|radial)-gradient\s*\(/.test(lower)) {
    dontViolations.push("ungrounded CSS gradient conflicts with catalog restraint");
  }
  if (/pure black|#000000/.test(dontsBlob) && /#000000\b/.test(lower)) {
    dontViolations.push("raw #000000 violates surface ladder neutrality");
  }
  if (dontViolations.length === 0) {
    passedChecks += 1;
  } else {
    findings.push({
      rule: "DS-DNA-06-DONTS-GUARD",
      severity: "warning",
      detail: `Violated Design System Don't guard(s): ${dontViolations.join("; ")}.`,
      hint: "Align surfaces and effects with the selected system's Do/Don't discipline.",
    });
  }

  const score = Math.round((passedChecks / totalChecks) * 100);
  return {
    ok: true,
    tool: "de-design-system-audit",
    slug: entry.slug,
    title: entry.title,
    score,
    passedChecks,
    totalChecks,
    matchedHexes,
    dosApplied: entry.dos ?? [],
    dontsGuard: entry.donts ?? [],
    dontsViolated: dontViolations,
    findings,
    hostUpgrade: resolveHostUpgrade("de-design-system-audit", ctx.env),
  };
}

export const BUILDER_TOOL_REGISTRY = {
  "de-phase-router": dePhaseRouter,
  "de-intake": deIntake,
  "de-scan-sketch": deScanSketch,
  "de-tokens-oklch": deTokensOklch,
  "de-brand-preview": deBrandPreview,
  "de-extract-contract": deExtractContract,
  "de-patch-dom": dePatchDom,
  "de-catalog-lookup": deCatalogLookup,
  "de-compile-motion": deCompileMotion,
  "de-lock-spine": deLockSpine,
  "de-emit-make-it-yours": deEmitMakeItYours,
  "de-detect-3d": deDetect3d,
  "de-serve-preview": deServePreview,
  "de-prep-media": dePrepMedia,
  "de-design-loop": deDesignLoopTool,
  "de-deliverable-capsule": deDeliverableCapsule,
  "de-promote-pattern": dePromotePattern,
  "de-chart-scaffold": deChartScaffold,
  "de-diagram-scaffold": deDiagramScaffold,
  "de-design-system-audit": deDesignSystemAudit,
};
