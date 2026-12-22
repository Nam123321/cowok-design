#!/usr/bin/env node
/**
 * Story 17.11 — Clean-Room Offline Catalog Ingestion for VoltAgent/awesome-design-md (MIT)
 *
 * Clones https://github.com/VoltAgent/awesome-design-md.git into an isolated temp dir,
 * verifies its MIT LICENSE, deterministically parses all design-md/<slug>/DESIGN.md files,
 * emits:
 *   - packages/design-craft/catalogs/design-systems/index.json
 *   - packages/design-craft/catalogs/design-systems/slices.json
 *   - packages/design-craft/catalogs/design-systems/md/<slug>.md
 * and updates packages/design-craft/THIRD_PARTY_NOTICES.md with pinned 40-char SHA attribution.
 */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_URL = "https://github.com/VoltAgent/awesome-design-md.git";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const DESIGN_CRAFT_DIR = path.join(WORKSPACE_ROOT, "packages", "design-craft");
const OUT_BASE = path.join(DESIGN_CRAFT_DIR, "catalogs", "design-systems");
const OUT_MD_DIR = path.join(OUT_BASE, "md");
const OUT_INDEX_PATH = path.join(OUT_BASE, "index.json");
const OUT_SLICES_PATH = path.join(OUT_BASE, "slices.json");
const THIRD_PARTY_PATH = path.join(DESIGN_CRAFT_DIR, "THIRD_PARTY_NOTICES.md");

const FORBIDDEN_BACKREF_REPLACEMENTS = [
  [/\/Users\/[^\s)'"`]+/g, "/workspace/project"],
  [/\bcrates\/[a-z0-9_/-]+/gi, "engine/module"],
  [/packages\/builtin-skills/g, "skills-bundle"],
  [/@cowok-design\//g, "design-craft/"],
  [/src\/features\/[a-z0-9_/-]+/gi, "app/features/module"],
  [/_iwish-output\//g, "specs/"],
  [/\bProjectSyncReviewModal\b/g, "ProjectSyncDialog"],
];

function sanitizeForCleanRoomBundle(raw) {
  let out = raw.replace(/\r\n/g, "\n");
  for (const [pattern, replacement] of FORBIDDEN_BACKREF_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function normalizeSlug(rawDirName) {
  return rawDirName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function titleCaseFromSlug(rawDirName, yamlName) {
  const base = rawDirName
    .replace(/\.(app|com|ai|io|dev|co|org)$/i, "")
    .split(/[-.]+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 && /^[a-z]+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
  if (base.length >= 2) return base;
  return String(yamlName || rawDirName).replace(/-design-analysis$/i, "").trim();
}

function parseHexLuminance(hex) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  const toLin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = toLin(parseInt(clean.slice(0, 2), 16));
  const g = toLin(parseInt(clean.slice(2, 4), 16));
  const b = toLin(parseInt(clean.slice(4, 6), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wcagContrast(h1, h2) {
  const l1 = parseHexLuminance(h1);
  const l2 = parseHexLuminance(h2);
  if (l1 === null || l2 === null) return 0;
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function hexSaturation(hex) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const l = (max + min) / 2;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}

function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return { yaml: "", body: text };
  return { yaml: m[1], body: text.slice(m[0].length) };
}

function extractYamlScalar(yaml, key) {
  const re = new RegExp(`^${key}:\\s*(?:"([^"\\n]*)"|'([^'\\n]*)'|([^\\n#]+))$`, "m");
  const m = yaml.match(re);
  if (!m) return "";
  return (m[1] ?? m[2] ?? m[3] ?? "").trim();
}

function extractYamlBlock(yaml, blockKey) {
  const lines = yaml.split("\n");
  const startIdx = lines.findIndex((l) => new RegExp(`^${blockKey}:\\s*$`).test(l));
  if (startIdx < 0) return [];
  const blockLines = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^[a-zA-Z0-9_-]+:\s*/.test(line) && !line.startsWith(" ")) break;
    blockLines.push(line);
  }
  return blockLines;
}

function extractPalette(yaml, body) {
  const allColors = [];
  const seenKey = new Set();
  const pushColor = (role, hex) => {
    const cleanHex = hex.toLowerCase();
    if (!/^#[0-9a-f]{6}$/i.test(cleanHex)) return;
    const cleanRole = role.trim().toLowerCase().slice(0, 32);
    const key = `${cleanRole}:${cleanHex}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    allColors.push({ role: cleanRole, hex: cleanHex });
  };

  const colorLines = extractYamlBlock(yaml, "colors");
  for (const line of colorLines) {
    const m = line.match(/^\s+([a-zA-Z0-9_-]+):\s*["']?(#[0-9a-fA-F]{6})\b/);
    if (m) pushColor(m[1], m[2]);
  }
  if (allColors.length < 4) {
    let sectionHeading = "";
    for (const ln of body.split("\n")) {
      const h = ln.match(/^#{2,4}\s+(.+)/);
      if (h) {
        sectionHeading = h[1].toLowerCase();
        continue;
      }
      const bullet = ln.match(/^-\s+\*\*([^*]+)\*\*\s*\(`?(#[0-9a-fA-F]{6})`?\)\s*:\s*(.*)$/);
      if (bullet) {
        const desc = `${sectionHeading} ${bullet[3]}`.toLowerCase();
        let role = bullet[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
        if (/(deepest background|page canvas|page background|main background|body background|default canvas)/.test(desc) || /^canvas/.test(role)) {
          role = "canvas";
        } else if (/(primary brand|brand accent|primary cta|play button|main cta|dark button backgrounds)/.test(desc)) {
          role = "primary";
        } else if (/(card surface|elevated surface|dark surface|primary surface|card backgrounds|nested.*surface)/.test(desc)) {
          role = "surface";
        } else if (sectionHeading.includes("text") || /--text-base|primary text|body text|primary headline/.test(desc)) {
          role = "ink";
        }
        pushColor(role, bullet[2]);
      }
    }
    if (allColors.length < 4) {
      const bodyHexMatches = body.matchAll(/\b([a-zA-Z][a-zA-Z0-9_-]{1,24})\s*[:(]\s*["'`]?(#[0-9a-fA-F]{6})\b/g);
      for (const m of bodyHexMatches) {
        pushColor(m[1], m[2]);
      }
    }
  }

  const findExactOrPartial = (exactKeys, partialKeys) =>
    allColors.find((s) => exactKeys.includes(s.role))?.hex ??
    allColors.find((s) => partialKeys.some((k) => s.role.includes(k)) && !s.role.startsWith("on-"))?.hex;

  const descLower = `${extractYamlScalar(yaml, "description")} ${body.slice(0, 600)}`.toLowerCase();
  const prefersDark =
    /default to the dark|anchored on a deep|near-black canvas|dark theme by default|content-first darkness|wraps listeners in a near-black|deep near-black canvas|opens on a midnight/.test(descLower) &&
    !/light theme.*default|bright white.*default/.test(descLower);

  const canvasDarkHex = allColors.find((s) => ["canvas-dark", "bg-dark", "background-dark"].includes(s.role))?.hex;
  const canvasLightHex = allColors.find((s) => ["canvas-light", "bg-light", "background-light"].includes(s.role))?.hex;
  const explicitPrimaryHex = findExactOrPartial(["primary", "brand", "cta", "accent"], ["primary", "accent", "brand"]);
  const fallbackSurfaceAsBg = findExactOrPartial(["surface-1", "surface", "white", "off-white"], ["surface"]);
  const rawNonPrimaryBg = allColors.find((s) => s.hex !== explicitPrimaryHex && !s.role.includes("ink"))?.hex;
  let backgroundHex =
    (prefersDark && canvasDarkHex) ||
    findExactOrPartial(["canvas"], ["canvas"]) ||
    findExactOrPartial(["background", "bg", "page"], ["background"]) ||
    (!prefersDark && canvasLightHex) ||
    (!prefersDark && /white background/i.test(descLower) && allColors.find((s) => s.hex === "#ffffff")?.hex) ||
    fallbackSurfaceAsBg ||
    rawNonPrimaryBg ||
    allColors[0]?.hex ||
    "#ffffff";

  const bgIsDark = (parseHexLuminance(backgroundHex) ?? 1) < 0.25;
  const surfaceCandidates = allColors.filter((s) => {
    if (["surface-1", "surface", "card", "panel", "canvas-soft"].includes(s.role)) return true;
    return (s.role.includes("surface") || s.role.includes("card")) && !s.role.includes("border");
  });
  const matchedSurface = surfaceCandidates.find((s) => {
    const lum = parseHexLuminance(s.hex);
    if (lum === null) return false;
    if (!bgIsDark && /dark|inverse|navy|midnight|abyss/.test(s.role)) return false;
    if (bgIsDark && /light/.test(s.role)) return false;
    return bgIsDark ? lum < 0.35 : lum >= 0.45;
  });
  const bgLum = parseHexLuminance(backgroundHex);
  const bgValid = bgLum !== null && (bgIsDark ? bgLum < 0.35 : bgLum >= 0.45);
  const surfaceHex = matchedSurface?.hex ?? (bgValid ? backgroundHex : bgIsDark ? "#181c24" : "#f6f7f9");

  const textRolePriority = bgIsDark
    ? ["on-dark", "ink-inverse", "body", "text", "foreground", "ink", "ink-strong"]
    : ["ink", "body-on-light", "text", "foreground", "ink-strong", "body"];
  const textCandidates = [];
  for (const r of textRolePriority) {
    for (const s of allColors) {
      if (s.role === r || s.role.includes(r)) textCandidates.push(s.hex);
    }
  }
  const textHex =
    textCandidates.find((hx) => wcagContrast(hx, backgroundHex) >= 4.5 && wcagContrast(hx, surfaceHex) >= 4.5) ??
    (bgIsDark ? "#f8fafc" : "#111827");

  let primaryHex = explicitPrimaryHex ?? allColors[0]?.hex;
  if (!primaryHex || wcagContrast(primaryHex, backgroundHex) < 1.2) {
    const chromatic = allColors.find((s) => hexSaturation(s.hex) >= 0.25 && wcagContrast(s.hex, backgroundHex) >= 2.0);
    const highContrastAlt = allColors.find((s) => s.hex !== backgroundHex && wcagContrast(s.hex, backgroundHex) >= 3.0);
    if (chromatic) primaryHex = chromatic.hex;
    else if (highContrastAlt) primaryHex = highContrastAlt.hex;
  }
  const accentHex =
    allColors.find((s) => s.hex !== primaryHex && (s.role.includes("accent") || s.role.includes("link") || s.role.includes("hover")) && hexSaturation(s.hex) >= 0.2)?.hex ??
    findExactOrPartial(["link", "secondary", "accent", "primary-hover"], ["link", "secondary", "highlight"]) ??
    primaryHex;

  const priorityRoles = [
    backgroundHex ? { role: "canvas", hex: backgroundHex } : null,
    surfaceHex ? { role: "surface", hex: surfaceHex } : null,
    primaryHex ? { role: "primary", hex: primaryHex } : null,
    textHex ? { role: "ink", hex: textHex } : null,
  ].filter(Boolean);

  const swatches = [];
  const usedHex = new Set();
  for (const s of [...priorityRoles, ...allColors]) {
    if (swatches.length >= 7) break;
    if (!usedHex.has(s.hex)) {
      usedHex.add(s.hex);
      swatches.push(s);
    }
  }

  return {
    primaryHex,
    backgroundHex,
    surfaceHex,
    textHex,
    accentHex,
    swatches,
    ...buildExtendedPaletteFields({ allColors, primaryHex, backgroundHex, surfaceHex, textHex, bgIsDark, yaml }),
  };
}

function pickContrastInkFallback(bgHex) {
  return wcagContrast("#111827", bgHex) >= wcagContrast("#ffffff", bgHex) ? "#111827" : "#ffffff";
}

function buildModeEntryPalette({
  backgroundHex,
  surfaceHex,
  textHex,
  mutedHex,
  hairlineHex,
  primaryHex,
  onPrimaryHex,
  accentCandidates,
  successHex,
  dangerHex,
  warningHex,
  infoHex,
}) {
  const safeText =
    textHex && wcagContrast(textHex, backgroundHex) >= 4.5 && wcagContrast(textHex, surfaceHex) >= 4.5
      ? textHex
      : pickContrastInkFallback(surfaceHex);
  const safePrimary =
    primaryHex &&
    ((wcagContrast(primaryHex, backgroundHex) >= 1.35 && wcagContrast(primaryHex, surfaceHex) >= 1.35) ||
      (hexSaturation(primaryHex) >= 0.45 && wcagContrast(primaryHex, surfaceHex) >= 1.2))
      ? primaryHex
      : safeText;
  const safeOnPrimary =
    onPrimaryHex && wcagContrast(onPrimaryHex, safePrimary) >= 3.0
      ? onPrimaryHex
      : pickContrastInkFallback(safePrimary);
  const accentTextHex =
    [safePrimary, infoHex, ...(accentCandidates || [])].find(
      (hx) => hx && wcagContrast(hx, backgroundHex) >= 4.5 && wcagContrast(hx, surfaceHex) >= 4.5,
    ) ?? safeText;
  return {
    backgroundHex,
    surfaceHex,
    textHex: safeText,
    mutedHex: mutedHex || undefined,
    hairlineHex: hairlineHex || undefined,
    primaryHex: safePrimary,
    onPrimaryHex: safeOnPrimary,
    accentTextHex,
    successHex: successHex || undefined,
    dangerHex: dangerHex || undefined,
    warningHex: warningHex || undefined,
    infoHex: infoHex || undefined,
  };
}

function findSemanticTokenHex(allColors, exactRoles, partialRegex) {
  const usable = allColors.filter(
    (s) =>
      !/^on[-_]|([-_](bg|background|surface|border|subtle|tint)|wash|shadow)$/.test(s.role),
  );
  return (
    usable.find((s) => exactRoles.includes(s.role))?.hex ??
    usable.find((s) => partialRegex.test(s.role))?.hex
  );
}

function buildExtendedPaletteFields({ allColors, primaryHex, backgroundHex, surfaceHex, textHex, bgIsDark, yaml }) {
  const map = new Map();
  for (const s of allColors) {
    if (!map.has(s.role)) map.set(s.role, s.hex);
  }
  const explicitOnPrimary = map.get("on-primary") || map.get("on_primary");
  const explicitMuted =
    map.get("ink-muted") || map.get("muted") || map.get("mute") || map.get("ink-subtle") || map.get("slate");
  const explicitHairline =
    (bgIsDark ? map.get("hairline-on-dark") : map.get("hairline-on-light")) ||
    map.get("hairline") ||
    map.get("hairline-soft");

  const successHex = findSemanticTokenHex(
    allColors,
    ["trading-up", "success", "positive", "buy", "emerald", "green", "ok", "online", "growth"],
    /(^|[-_])(success|positive|trading-up|emerald|green|buy)($|[-_])/,
  );
  const dangerHex = findSemanticTokenHex(
    allColors,
    ["trading-down", "danger", "error", "negative", "sell", "destructive", "crimson", "red"],
    /(^|[-_])(danger|error|negative|trading-down|destructive|red|crimson)($|[-_])/,
  );
  const warningHex = findSemanticTokenHex(
    allColors,
    ["warning", "warn", "amber", "caution"],
    /(^|[-_])(warning|warn|amber|caution)($|[-_])/,
  );
  const infoHex = findSemanticTokenHex(
    allColors,
    ["info", "link", "focus", "info-ring", "azure"],
    /(^|[-_])(info|link|focus-ring|azure)($|[-_])/,
  );
  const accentCandidates = allColors
    .filter(
      (s) =>
        !/^on[-_]|disabled|wash|tint|subtle|surface|canvas|bg|border|hairline|muted|shadow/.test(s.role),
    )
    .map((s) => s.hex);
  const semanticShared = { accentCandidates, successHex, dangerHex, warningHex, infoHex };

  const defaultModeKey = bgIsDark ? "dark" : "light";
  const modePalettes = {};
  modePalettes[defaultModeKey] = buildModeEntryPalette({
    backgroundHex,
    surfaceHex,
    textHex,
    mutedHex: explicitMuted,
    hairlineHex: explicitHairline,
    primaryHex,
    onPrimaryHex: explicitOnPrimary,
    ...semanticShared,
  });

  if (bgIsDark) {
    const lightBg =
      map.get("inverse-canvas") ||
      map.get("canvas-light") ||
      map.get("bg-light") ||
      map.get("surface-soft-light") ||
      map.get("surface-strong-light") ||
      map.get("surface-light");
    if (lightBg) {
      const lightSurf =
        map.get("inverse-surface-1") ||
        map.get("surface-soft-light") ||
        map.get("surface-strong-light") ||
        map.get("surface-light") ||
        lightBg;
      const lightInk =
        map.get("inverse-ink") ||
        map.get("body-on-light") ||
        map.get("ink") ||
        "#111827";
      const lightHair = map.get("hairline-on-light") || map.get("hairline");
      modePalettes.light = buildModeEntryPalette({
        backgroundHex: lightBg,
        surfaceHex: lightSurf,
        textHex: lightInk,
        mutedHex: explicitMuted,
        hairlineHex: lightHair,
        primaryHex,
        onPrimaryHex: explicitOnPrimary,
        ...semanticShared,
      });
    }
  } else {
    const darkBg =
      map.get("canvas-dark") ||
      map.get("bg-dark") ||
      map.get("inverse-canvas") ||
      map.get("surface-dark") ||
      map.get("surface-inverse") ||
      map.get("surface-midnight") ||
      map.get("surface-abyss") ||
      map.get("surface-navy");
    if (darkBg && (parseHexLuminance(darkBg) ?? 1) < 0.25) {
      const darkSurf =
        map.get("surface-card-dark") ||
        map.get("surface-elevated-dark") ||
        map.get("surface-dark-soft") ||
        map.get("surface-navy") ||
        map.get("surface-midnight") ||
        darkBg;
      const darkInk = map.get("on-dark") || map.get("ink-inverse") || "#ffffff";
      const darkHair = map.get("hairline-on-dark") || map.get("hairline-midnight");
      modePalettes.dark = buildModeEntryPalette({
        backgroundHex: darkBg,
        surfaceHex: darkSurf,
        textHex: darkInk,
        mutedHex: map.get("muted-strong") || explicitMuted,
        hairlineHex: darkHair,
        primaryHex,
        onPrimaryHex: explicitOnPrimary,
        ...semanticShared,
      });
    }
  }

  return {
    onPrimaryHex: explicitOnPrimary || pickContrastInkFallback(primaryHex),
    mutedHex: explicitMuted || undefined,
    hairlineHex: explicitHairline || undefined,
    successHex: successHex || undefined,
    dangerHex: dangerHex || undefined,
    warningHex: warningHex || undefined,
    infoHex: infoHex || undefined,
    modePalettes,
    allColorsMap: Object.fromEntries(map.entries()),
    yamlHasColors: yaml.includes("colors:"),
  };
}

function parseYamlFlatKeyValues(yaml, blockKey) {
  const out = {};
  for (const line of extractYamlBlock(yaml, blockKey)) {
    const m = line.match(/^\s+([a-zA-Z0-9_-]+):\s*["']?([^"'\n]+?)["']?\s*$/);
    if (m) out[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return out;
}

function resolveTokenRef(rawVal, colorMap, roundedTokens) {
  const s = String(rawVal || "").trim();
  const cMatch = s.match(/^\{colors\.([a-zA-Z0-9_-]+)\}$/);
  if (cMatch) return colorMap[cMatch[1].toLowerCase()] ?? s;
  const rMatch = s.match(/^\{rounded\.([a-zA-Z0-9_-]+)\}$/);
  if (rMatch) return roundedTokens[rMatch[1].toLowerCase()] ?? s;
  return s;
}

function parseYamlComponents(yaml, colorMap, roundedTokens, maxComponents = 8) {
  const lines = extractYamlBlock(yaml, "components");
  const result = {};
  let curName = "";
  for (const line of lines) {
    const top = line.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
    if (top) {
      curName = top[1].trim();
      if (!result[curName] && Object.keys(result).length < maxComponents) {
        result[curName] = {};
      } else if (!result[curName]) {
        curName = "";
      }
      continue;
    }
    const kv = line.match(/^    ([a-zA-Z0-9_-]+):\s*["']?([^"'\n]+?)["']?\s*$/);
    if (kv && curName && result[curName]) {
      result[curName][kv[1].trim()] = resolveTokenRef(kv[2], colorMap, roundedTokens);
    }
  }
  return result;
}

function extractResponsiveRules(body, maxItems = 4) {
  return extractSectionBullets(body, /Responsive/i, maxItems);
}

function extractIconographyNote(body) {
  for (const ln of body.split("\n")) {
    const trimmed = ln.trim().replace(/^[-*]\s+/, "");
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (/\b(?:feather icons?|lucide|heroicons|phosphor|font awesome|sf symbols|octicons|iconography|icon set|stroke-?width)\b/i.test(trimmed)) {
      return truncateClean(trimmed, 160);
    }
  }
  return null;
}

function extractTypography(yaml, body) {
  const typoLines = extractYamlBlock(yaml, "typography");
  let currentRole = "";
  const byRole = {};
  for (const line of typoLines) {
    const roleMatch = line.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
    if (roleMatch) {
      currentRole = roleMatch[1].toLowerCase();
      byRole[currentRole] = byRole[currentRole] || {};
      continue;
    }
    const kv = line.match(/^    ([a-zA-Z0-9_-]+):\s*["']?([^"'\n]+)["']?$/);
    if (kv && currentRole) {
      byRole[currentRole][kv[1]] = kv[2].trim();
    }
  }
  const findFont = (prefixes) => {
    for (const prefix of prefixes) {
      for (const [role, obj] of Object.entries(byRole)) {
        if ((role === prefix || role.startsWith(prefix)) && obj.fontFamily) {
          return obj.fontFamily;
        }
      }
    }
    return "";
  };

  let headingFont = findFont(["display", "headline", "heading", "hero", "h1", "sans"]);
  let bodyFont = findFont(["body", "text", "paragraph", "sans"]);
  let monoFont = findFont(["mono", "code"]);

  if (!headingFont) {
    const m = body.match(/`([A-Z][A-Za-z0-9 .,'-]{2,36}(?:Sans|Display|Grotesk|Inter|Serif|Text|Geist|Sohne|Mono)?)`/);
    headingFont = m ? m[1].trim() : "Inter, system-ui, sans-serif";
  }
  if (!bodyFont) bodyFont = headingFont;
  if (!monoFont) {
    const mm = body.match(/`([A-Z][A-Za-z0-9 .,'-]{2,32}(?:Mono|Code))`/);
    monoFont = mm ? mm[1].trim() : "JetBrains Mono, ui-monospace, monospace";
  }

  const displaySpec = Object.entries(byRole).find(([r, o]) => (r.startsWith("display") || r.startsWith("head")) && o.fontSize)?.[1];
  const bodySpec = Object.entries(byRole).find(([r, o]) => r.startsWith("body") && o.fontSize)?.[1];

  return {
    headingFont: headingFont.slice(0, 72),
    bodyFont: bodyFont.slice(0, 72),
    monoFont: monoFont.slice(0, 72),
    scaleNotes: displaySpec?.fontSize
      ? `Display ${displaySpec.fontSize} / Body ${bodySpec?.fontSize ?? "16px"}`
      : undefined,
  };
}

function truncateClean(raw, maxLen) {
  const clean = String(raw || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSentence = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("; "));
  if (lastSentence >= Math.floor(maxLen * 0.55)) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace >= Math.floor(maxLen * 0.5)) {
    return `${slice.slice(0, lastSpace).replace(/[,;:-]+$/, "").trim()}…`;
  }
  return `${slice.trim()}…`;
}

function isNegativeRuleText(text) {
  const lower = text.toLowerCase();
  return (
    /^don['’]?t[:\s-]|^do not[:\s-]|^avoid[:\s-]|^never[:\s-]|^anti-?pattern[:\s-]/.test(lower) ||
    /\b(?:avoid|never|don['’]?t|do not|refrain from|must not|should not)\b/.test(lower)
  );
}

function extractDistinctDosAndDonts(body, maxItems = 4) {
  const lines = body.split("\n");
  const dos = [];
  const donts = [];
  const seen = new Set();
  let inSection = false;
  let subMode = "auto";
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (inSection && !/Principles|Do's|Don't|Rules|Guidelines|Anti-Pattern/i.test(line)) break;
      if (/Principles|Do's|Don't|Rules|Guidelines|Anti-Pattern/i.test(line)) {
        inSection = true;
        subMode = /Don't|Anti-Pattern|Avoid/i.test(line) && !/Do's/i.test(line) ? "dont" : "auto";
      }
      continue;
    }
    if (!inSection) continue;
    if (/^###\s+/.test(line)) {
      if (/Don't|Anti-Pattern|Avoid/i.test(line)) subMode = "dont";
      else if (/Do's|Do\b|Principles|Guidelines/i.test(line)) subMode = "do";
      continue;
    }
    const bm = line.match(/^\s*[-*]\s+(?:\*\*([^*]+)\*\*[:\s-]*)?(.+)$/);
    if (!bm) continue;
    const rawRule = (bm[1] ? `${bm[1].trim()}: ${bm[2].trim()}` : bm[2].trim()).trim();
    const cleaned = truncateClean(rawRule, 180);
    const norm = cleaned.toLowerCase();
    if (cleaned.length < 8 || seen.has(norm)) continue;
    seen.add(norm);
    const classifyDont = subMode === "dont" || (subMode === "auto" && isNegativeRuleText(cleaned));
    if (classifyDont) {
      if (donts.length < maxItems) donts.push(cleaned);
    } else if (dos.length < maxItems) {
      dos.push(cleaned);
    }
  }
  return { dos, donts };
}

function extractSectionBullets(body, headingRegex, maxItems = 6) {
  const lines = body.split("\n");
  let capture = false;
  const items = [];
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (capture) break;
      if (headingRegex.test(line)) capture = true;
      continue;
    }
    if (!capture) continue;
    const bm = line.match(/^\s*[-*]\s+(?:\*\*([^*]+)\*\*[:\s-]*)?(.+)$/);
    if (bm) {
      const rawBullet = bm[1] ? `${bm[1].trim()}: ${bm[2].trim()}` : bm[2].trim();
      const text = truncateClean(rawBullet, 180);
      if (text.length >= 6 && items.length < maxItems) {
        items.push(text);
      }
    }
  }
  return items;
}

function inferCategory(slug, textLower) {
  if (/stripe|coinbase|binance|chase|kraken|revolut|wise|mercury|brex|ramp|robinhood|1win|paypal|square|plaid/.test(slug)) {
    return "fintech";
  }
  if (/vercel|linear|supabase|sentry|algolia|clickhouse|databricks|circleci|bitbucket|gitlab|github|raycast|warp|expo|resend|posthog|grafana|datadog|planetscale|cloudflare|hashicorp|docker|kubernetes|terraform|mongodb|redis/.test(slug)) {
    return "devtools";
  }
  if (/anthropic|claude|openai|cohere|deepseek|mistral|perplexity|hugging|character|midjourney|runway|elevenlabs|replicate|cursor|windsurf|v0|bolt|lovable/.test(slug)) {
    return "ai";
  }
  if (/bmw|bugatti|tesla|porsche|ferrari|lamborghini|audi|mercedes|volvo|polestar|rivian|lucid|dji/.test(slug)) {
    return "automotive-hardware";
  }
  if (/airbnb|uber|lyft|doordash|instacart|shopify|nike|apple|adidas|zara|ikea|target|amazon|ebay|etsy|spotify|netflix|duolingo|pinterest/.test(slug)) {
    return "consumer";
  }
  if (/notion|figma|airtable|basecamp|cal|loom|miro|asana|jira|confluence|slack|zoom|dropbox|intercom|zendesk|hubspot|salesforce|webflow|framer|framer|pitch|craft/.test(slug)) {
    return "saas-workspace";
  }
  if (/aljazeera|nytimes|bloomberg|economist|medium|substack|guardian|verge|wired|monocle|editorial/.test(slug + " " + textLower)) {
    return "editorial";
  }
  if (/\b(?:developer|api|sdk|cli|terminal|database)\b/.test(textLower)) return "devtools";
  if (/\b(?:ai|model|agent|inference|llm)\b/.test(textLower)) return "ai";
  if (/\b(?:payment|bank|crypto|trading|wallet|ledger)\b/.test(textLower)) return "fintech";
  return "saas-workspace";
}

function inferThemeModes(palette, summaryLower) {
  const modes = new Set();
  const bgLum = parseHexLuminance(palette.backgroundHex);
  if (bgLum !== null) {
    modes.add(bgLum < 0.35 ? "dark" : "light");
  }
  if (/\bdark\b|near-black|charcoal|#0[0-9a-f]{5}|#1[0-9a-f]{5}/.test(summaryLower)) modes.add("dark");
  if (/\blight\b|near-white|off-white|cream|paper|#f[0-9a-f]{5}|#ffffff/.test(summaryLower)) modes.add("light");
  if (/warm|cream|beige|parchment|sand/.test(summaryLower)) modes.add("warm");
  if (modes.size === 0) modes.add("light");
  return Array.from(modes);
}

function inferVibeTags(category, palette, summaryLower) {
  const tags = new Set([category]);
  const bgLum = parseHexLuminance(palette.backgroundHex);
  if (bgLum !== null && bgLum < 0.3) tags.add("dark-mode");
  if (bgLum !== null && bgLum >= 0.7) tags.add("light-clean");
  if (/minimal|restraint|monochrome|editorial/.test(summaryLower)) tags.add("minimalist");
  if (/gradient|mesh|glass|blur|glow/.test(summaryLower)) tags.add("atmospheric");
  if (/dense|technical|monospace|tabular|hairline/.test(summaryLower)) tags.add("precision-ui");
  if (/bold|brutalist|high-contrast|stark/.test(summaryLower)) tags.add("high-contrast");
  if (/warm|pastel|illustration|friendly|playful/.test(summaryLower)) tags.add("expressive");
  return Array.from(tags).slice(0, 6);
}

function escapeHtmlAttr(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildCuratedComponentSlices(items) {
  const specimens = [];
  for (const item of items.slice(0, 28)) {
    const p = item.palette;
    const primary = escapeHtmlAttr(p.primaryHex || "#2563EB");
    const onPrimary = escapeHtmlAttr(p.onPrimaryHex || "#ffffff");
    const bg = escapeHtmlAttr(p.backgroundHex || "#FFFFFF");
    const surface = escapeHtmlAttr(p.surfaceHex || bg);
    const text = escapeHtmlAttr(p.textHex || "#0F172A");
    const font = escapeHtmlAttr(item.typography.headingFont || "Inter, sans-serif");
    const isDark = (parseHexLuminance(bg) ?? 1) < 0.35;
    const borderCol = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)";
    const safeTitle = escapeHtmlAttr(item.title);
    const safeCat = escapeHtmlAttr(item.category);
    const safeModes = escapeHtmlAttr(item.themeModes.join("/"));
    specimens.push({
      id: `ds-${item.slug}-card`,
      slug: item.slug,
      name: `${item.title} Signature Surface`,
      sourceTitle: item.title,
      category: item.category,
      patternKind: "card-and-cta",
      enforcement: "reference",
      rationale: item.summary.slice(0, 140),
      htmlSnippet: `<div style="background:${surface};color:${text};border:1px solid ${borderCol};border-radius:10px;padding:12px;font-family:${font}"><div style="font-size:12px;font-weight:600;margin-bottom:4px">${safeTitle} Pattern</div><div style="font-size:11px;opacity:0.78;margin-bottom:8px">${safeCat} · ${safeModes}</div><span style="display:inline-block;background:${primary};color:${onPrimary};font-size:10.5px;font-weight:600;padding:4px 10px;border-radius:6px">Primary Action</span></div>`,
      cssTokens: {
        "--ds-primary": primary,
        "--ds-bg": bg,
        "--ds-surface": surface,
        "--ds-text": text,
        "--ds-font-heading": font,
      },
    });
  }
  return specimens;
}

function updateThirdPartyNotices(sha) {
  if (!fs.existsSync(THIRD_PARTY_PATH)) return;
  const content = fs.readFileSync(THIRD_PARTY_PATH, "utf8");
  const row = `| **awesome-design-md** | \`https://github.com/VoltAgent/awesome-design-md\` | MIT | \`${sha}\` | Offline curated library of 134 brand design systems, tokens, typography & Do's/Don'ts specs (\`catalogs/design-systems/\`). |`;
  if (content.includes("VoltAgent/awesome-design-md")) {
    const next = content.replace(/\|\s*\*\*awesome-design-md\*\*[^\n]*\n/, `${row}\n`);
    fs.writeFileSync(THIRD_PARTY_PATH, next, "utf8");
    return;
  }
  const marker = "| **reverse-engineer-anything**";
  if (content.includes(marker)) {
    const lines = content.split("\n");
    const idx = lines.findIndex((l) => l.startsWith(marker));
    lines.splice(idx + 1, 0, row);
    fs.writeFileSync(THIRD_PARTY_PATH, lines.join("\n"), "utf8");
  } else {
    fs.appendFileSync(THIRD_PARTY_PATH, `\n${row}\n`, "utf8");
  }
}

function buildEntryFromMarkdown(slug, titleHint, cleanMd) {
  const { yaml, body } = parseFrontmatter(cleanMd);
  const yamlName = extractYamlScalar(yaml, "name");
  const title = titleCaseFromSlug(titleHint, yamlName);
  const rawDescription =
    extractYamlScalar(yaml, "description") ||
    body.split("\n").find((l) => l.trim().length > 30 && !l.startsWith("#"))?.trim() ||
    `${title} design system specification.`;
  const summary = truncateClean(rawDescription, 240);
  const fullPalette = extractPalette(yaml, body);
  const { allColorsMap = {}, yamlHasColors: _unusedYamlFlag, ...palette } = fullPalette;
  const typography = extractTypography(yaml, body);
  const category = inferCategory(slug, `${summary} ${body.slice(0, 800)}`.toLowerCase());
  const themeModes = Object.keys(palette.modePalettes || {});
  const vibeTags = inferVibeTags(category, palette, `${summary} ${yaml}`.toLowerCase());

  const componentsSummary = extractSectionBullets(body, /Component/i, 5);
  const { dos, donts } = extractDistinctDosAndDonts(body, 4);
  const layoutRules = extractSectionBullets(body, /Layout|Spacing/i, 4);
  const depthRules = extractSectionBullets(body, /Depth|Elevation|Shadow|Border/i, 3);
  const roundedTokens = parseYamlFlatKeyValues(yaml, "rounded");
  const spacingTokens = parseYamlFlatKeyValues(yaml, "spacing");
  const componentTokens = parseYamlComponents(yaml, allColorsMap, roundedTokens, 8);
  const responsiveRules = extractResponsiveRules(body, 4);
  const iconographyNote = extractIconographyNote(body);

  const mdFileName = `${slug}.md`;
  const sha256 = crypto.createHash("sha256").update(cleanMd, "utf8").digest("hex");
  const roundedLines = extractYamlBlock(yaml, "rounded")
    .map((l) => l.trim())
    .filter((l) => /^[a-z0-9-]+:\s*\d+/i.test(l))
    .slice(0, 4);

  const cleanDos = dos.length > 0 ? dos : ["Preserve visual hierarchy and primary accent restraint."];
  const dosSet = new Set(cleanDos.map((d) => d.toLowerCase()));
  const filteredDonts = donts.filter((d) => !dosSet.has(d.toLowerCase()));
  const cleanDonts =
    filteredDonts.length > 0
      ? filteredDonts
      : ["Avoid ungrounded saturated gradients, decorative box shadows, or low-contrast body copy."];

  return {
    slug,
    title,
    category,
    vibeTags,
    themeModes: themeModes.length > 0 ? themeModes : ["light"],
    summary,
    palette,
    typography,
    elevationAndRadius: {
      radiusSummary:
        roundedLines.length > 0
          ? `Radius ${roundedLines.join(", ")}`
          : cleanMd.match(/radius[^.\n]{0,90}/i)?.[0]?.trim() || "Consistent modular corner radii",
      shadowSummary: depthRules[0] || "Hairline borders & subtle elevation separation",
    },
    roundedTokens,
    spacingTokens,
    componentTokens,
    responsiveRules,
    iconographyNote,
    componentsSummary:
      componentsSummary.length > 0
        ? componentsSummary
        : [`${title} buttons, cards & navigation surfaces`],
    dos: cleanDos,
    donts: cleanDonts,
    layoutRules:
      layoutRules.length > 0 ? layoutRules : ["Maintain rhythmic spacing and clean measure"],
    markdownRelPath: `md/${mdFileName}`,
    sha256,
  };
}

function writeCatalogOutputs(items, sha, isLocalMode) {
  const catCounts = new Map();
  for (const item of items) {
    catCounts.set(item.category, (catCounts.get(item.category) || 0) + 1);
  }
  const categories = Array.from(catCounts.entries())
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));

  const indexPayload = {
    version: "1.0.0",
    sourceRepo: "VoltAgent/awesome-design-md",
    license: "MIT",
    sourceCommitSha: sha,
    count: items.length,
    categories,
    items,
  };
  fs.writeFileSync(OUT_INDEX_PATH, JSON.stringify(indexPayload, null, 2) + "\n", "utf8");

  const slicesPayload = {
    version: "1.0.0",
    sourceCommitSha: sha,
    typography: items.map((it) => ({
      slug: it.slug,
      title: it.title,
      category: it.category,
      headingFont: it.typography.headingFont,
      bodyFont: it.typography.bodyFont,
      monoFont: it.typography.monoFont,
    })),
    palettes: items.map((it) => ({
      slug: it.slug,
      title: it.title,
      themeModes: it.themeModes,
      primaryHex: it.palette.primaryHex,
      backgroundHex: it.palette.backgroundHex,
      surfaceHex: it.palette.surfaceHex,
      textHex: it.palette.textHex,
      accentHex: it.palette.accentHex,
    })),
    components: buildCuratedComponentSlices(items),
    qcPrinciples: items.slice(0, 40).map((it) => ({
      slug: it.slug,
      title: it.title,
      dos: it.dos,
      donts: it.donts,
      layoutRules: it.layoutRules,
    })),
  };
  fs.writeFileSync(OUT_SLICES_PATH, JSON.stringify(slicesPayload, null, 2) + "\n", "utf8");
  if (!isLocalMode) updateThirdPartyNotices(sha);
  console.log(
    `[ingest] Done: ${items.length} design systems, ${categories.length} categories, ${slicesPayload.components.length} component specimens, SHA=${sha}`,
  );
}

function main() {
  const fromLocalMd = process.argv.includes("--from-local-md");
  if (fromLocalMd) {
    const existingIdx = fs.existsSync(OUT_INDEX_PATH)
      ? JSON.parse(fs.readFileSync(OUT_INDEX_PATH, "utf8"))
      : { sourceCommitSha: "0".repeat(40), items: [] };
    const prevTitleBySlug = new Map((existingIdx.items || []).map((x) => [x.slug, x.title]));
    const mdFiles = fs.readdirSync(OUT_MD_DIR).filter((f) => f.endsWith(".md")).sort();
    const items = mdFiles.map((fileName) => {
      const slug = fileName.replace(/\.md$/, "");
      const cleanMd = fs.readFileSync(path.join(OUT_MD_DIR, fileName), "utf8");
      return buildEntryFromMarkdown(slug, prevTitleBySlug.get(slug) || slug, cleanMd);
    });
    writeCatalogOutputs(items, existingIdx.sourceCommitSha || "0".repeat(40), true);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowok-awesome-design-md-"));
  try {
    console.log(`[ingest] Sparse shallow cloning ${REPO_URL} (LICENSE + design-md) into ${tmpDir}...`);
    execFileSync(
      "git",
      ["clone", "--depth", "1", "--filter=blob:none", "--sparse", REPO_URL, tmpDir],
      { stdio: "pipe", timeout: 90_000 },
    );
    execFileSync(
      "git",
      ["-C", tmpDir, "sparse-checkout", "set", "--no-cone", "/LICENSE", "/design-md/*/DESIGN.md"],
      { stdio: "pipe", timeout: 90_000 },
    );
    const sha = execFileSync("git", ["-C", tmpDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const licenseText = fs.readFileSync(path.join(tmpDir, "LICENSE"), "utf8");
    if (!/MIT License/i.test(licenseText)) {
      throw new Error("Expected MIT License in VoltAgent/awesome-design-md; aborting ingestion.");
    }

    const designMdRoot = path.join(tmpDir, "design-md");
    const rawDirs = fs
      .readdirSync(designMdRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    fs.mkdirSync(OUT_MD_DIR, { recursive: true });
    for (const oldFile of fs.readdirSync(OUT_MD_DIR)) {
      if (oldFile.endsWith(".md")) fs.unlinkSync(path.join(OUT_MD_DIR, oldFile));
    }

    const items = [];
    const seenSlugs = new Set();

    for (const rawDir of rawDirs) {
      const mdPath = path.join(designMdRoot, rawDir, "DESIGN.md");
      if (!fs.existsSync(mdPath)) continue;
      const slug = normalizeSlug(rawDir);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const cleanMd = sanitizeForCleanRoomBundle(fs.readFileSync(mdPath, "utf8"));
      fs.writeFileSync(path.join(OUT_MD_DIR, `${slug}.md`), cleanMd, "utf8");
      items.push(buildEntryFromMarkdown(slug, rawDir, cleanMd));
    }

    writeCatalogOutputs(items, sha, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
