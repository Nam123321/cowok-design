import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PathJailError, readJailedFile } from "./path-jail.mjs";
import { computeFileSha256, resolveHostUpgrade, verifySessionReceipts } from "./builder-tools.mjs";
import {
  analyzeMotionFrames,
  classifyEasingCurve,
  expandTraceFrames,
  scoreMotionReport,
} from "./motion-audit.mjs";

const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_ROOT = path.resolve(ENGINE_DIR, "..");

function loadCatalog(relPath) {
  return JSON.parse(fs.readFileSync(path.join(BUNDLE_ROOT, relPath), "utf8"));
}

function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

function srgbChannelToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function parseHexToLinearRgb(hex) {
  const clean = hex.trim().replace(/^#/, "");
  const expanded =
    clean.length === 3
      ? clean.split("").map((ch) => ch + ch).join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new Error(`Invalid hex color '${hex}'`);
  }
  const r = parseInt(expanded.slice(0, 2), 16) / 255;
  const g = parseInt(expanded.slice(2, 4), 16) / 255;
  const b = parseInt(expanded.slice(4, 6), 16) / 255;
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}

function parseOklchToLinearRgb(str) {
  const match = str.trim().match(/^oklch\(\s*([0-9.]+%?)\s+([0-9.]+)\s+([0-9.]+)(?:deg)?\s*\)$/i);
  if (!match) {
    throw new Error(`Invalid OKLCH color '${str}'`);
  }
  const rawL = match[1];
  const L = rawL.endsWith("%") ? parseFloat(rawL) / 100 : parseFloat(rawL);
  const C = parseFloat(match[2]);
  const hRad = (parseFloat(match[3]) * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const rLin = clamp01(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const gLin = clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bLin = clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
  return [rLin, gLin, bLin];
}

function colorToLuminance(color) {
  const [r, g, b] = color.trim().startsWith("#")
    ? parseHexToLinearRgb(color)
    : parseOklchToLinearRgb(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg, bg) {
  const l1 = colorToLuminance(fg);
  const l2 = colorToLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function qcA11yContrast(input = {}, ctx = {}) {
  const pairs = Array.isArray(input.pairs) ? input.pairs : [];
  const results = [];
  const violations = [];
  for (const pair of pairs) {
    const ratio = contrastRatio(String(pair.fg), String(pair.bg));
    const minRequired = pair.largeText ? 3.0 : 4.5;
    const passed = ratio >= minRequired;
    const entry = {
      name: String(pair.name ?? "unnamed-pair"),
      fg: pair.fg,
      bg: pair.bg,
      ratio,
      minRequired,
      aaPass: passed,
      aaaPass: ratio >= (pair.largeText ? 4.5 : 7.0),
    };
    results.push(entry);
    if (!passed) {
      violations.push(entry);
    }
  }
  const passRatio = results.length === 0 ? 1 : (results.length - violations.length) / results.length;
  return {
    tool: "qc-a11y-contrast",
    passed: violations.length === 0,
    checkedPairs: results.length,
    pairs: results,
    violations,
    score: Number((passRatio * 10).toFixed(2)),
    hostUpgrade: resolveHostUpgrade("qc-a11y-contrast", ctx.env),
  };
}

const JARGON_PATTERNS = [
  /\bBYOS\b/g,
  /\bCRDT\b/g,
  /\bSQLite\s+WAL\b/gi,
  /\bJSON-RPC\b/gi,
  /\bSSOT\b/g,
  /\bMCP\s+stdio\b/gi,
  /\bFMEA\b/g,
  /\bRBAC\/PBAC\b/g,
];

const PLACEHOLDER_PATTERNS = [
  /\blorem\s+ipsum\b/gi,
  /\bTODO\b/g,
  /\bFIXME\b/g,
  /\bTBD\b/g,
  /\bcoming\s+soon\b/gi,
  /\bjohn\s+doe\b/gi,
];

const CLICHE_PATTERNS = [
  /\bsupercharge\s+your\s+workflow\b/gi,
  /\bseamless\s+synergy\b/gi,
  /\brevolutionize\s+your\b/gi,
];

function collectPatternMatches(content, patterns, ruleId, messagePrefix) {
  const found = [];
  for (const regex of patterns) {
    const matches = content.match(regex);
    if (matches) {
      for (const m of matches) {
        found.push({ ruleId, severity: "error", match: m, message: `${messagePrefix}: '${m}'` });
      }
    }
  }
  return found;
}

function collectAdvisoryHeadingDuplicates(content) {
  const findings = [];
  const seenHeadings = new Map();
  const headingRe = /<(h[1-3])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = headingRe.exec(content)) !== null) {
    const attrs = m[2] ?? "";
    if (/\baria-hidden\s*=\s*["']true["']/i.test(attrs)) {
      continue;
    }
    const inner = m[3] ?? "";
    const childTexts = [];
    const childRe = /<(span|div|strong|em|b|i)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
    let cm;
    while ((cm = childRe.exec(inner)) !== null) {
      if (/\baria-hidden\s*=\s*["']true["']/i.test(cm[2] ?? "")) continue;
      const txt = (cm[3] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
      if (txt.length >= 2) childTexts.push(txt);
    }
    const childCounts = new Map();
    for (const ct of childTexts) {
      childCounts.set(ct, (childCounts.get(ct) ?? 0) + 1);
    }
    for (const [ct, count] of childCounts.entries()) {
      if (count > 1) {
        findings.push({
          ruleId: "ADVISORY_DUPLICATE_HEADING_TEXT",
          severity: "warning",
          match: ct,
          message: `Duplicate text '${ct}' inside <${m[1].toLowerCase()}> without aria-hidden="true" may be read twice by screen readers`,
        });
      }
    }

    const strippedHidden = inner.replace(/<([a-z0-9-]+)\b[^>]*\baria-hidden\s*=\s*["']true["'][^>]*>[\s\S]*?<\/\1>/gi, " ");
    const normText = strippedHidden.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    if (normText.length >= 2) {
      const prev = seenHeadings.get(normText) ?? 0;
      if (prev >= 1) {
        findings.push({
          ruleId: "ADVISORY_DUPLICATE_HEADING_TEXT",
          severity: "warning",
          match: normText,
          message: `Duplicate heading text '${normText}' in <${m[1].toLowerCase()}> lacks aria-hidden="true"`,
        });
      }
      seenHeadings.set(normText, prev + 1);
    }
  }
  return findings;
}

function extractCssStyleRules(cssText) {
  const rules = [];
  let i = 0;
  const len = cssText.length;
  while (i < len) {
    const open = cssText.indexOf("{", i);
    if (open === -1) break;
    const sel = cssText.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < len && depth > 0) {
      if (cssText[j] === "{") depth += 1;
      else if (cssText[j] === "}") depth -= 1;
      j += 1;
    }
    const body = cssText.slice(open + 1, Math.max(open + 1, j - 1));
    if (sel.startsWith("@") && body.includes("{")) {
      rules.push(...extractCssStyleRules(body));
    } else if (!sel.startsWith("@")) {
      rules.push({ selector: sel, body });
    }
    i = j;
  }
  return rules;
}

function collectAdvisoryPreOverflow(content) {
  const preTags = [...content.matchAll(/<pre\b([^>]*)>/gi)];
  if (preTags.length === 0) return [];
  let hasOverflowX = false;
  let hasMinWidthZero = false;
  const overflowRe = /overflow-x\s*:\s*(?:auto|scroll)\b/i;
  const minWidthRe = /min-width\s*:\s*0(?:px)?(?:\s|;|}|!|$)/i;

  for (const m of preTags) {
    const inlineStyle = (m[1] ?? "").match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const styleVal = inlineStyle ? (inlineStyle[1] ?? inlineStyle[2] ?? "") : "";
    if (overflowRe.test(styleVal)) hasOverflowX = true;
    if (minWidthRe.test(styleVal)) hasMinWidthZero = true;
  }
  for (const styleMatch of content.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const rule of extractCssStyleRules(styleMatch[1] ?? "")) {
      if (!/\bpre\b/i.test(rule.selector)) continue;
      if (overflowRe.test(rule.body)) hasOverflowX = true;
      if (minWidthRe.test(rule.body)) hasMinWidthZero = true;
    }
  }
  if (hasOverflowX && hasMinWidthZero) return [];
  const missing = [!hasOverflowX ? "overflow-x: auto" : null, !hasMinWidthZero ? "min-width: 0" : null]
    .filter(Boolean)
    .join(" and ");
  return [
    {
      ruleId: "ADVISORY_PRE_OVERFLOW_GUARD",
      severity: "warning",
      match: "<pre>",
      message: `<pre> block lacks ${missing} in CSS to prevent grid/flex horizontal overflow`,
    },
  ];
}

function collectAdvisoryCompactButtons(content) {
  const findings = [];
  const heightRe = /(?:^|[;{\s])(?:min-|max-)?height\s*:\s*(\d+(?:\.\d+)?)px\b/gi;

  for (const m of content.matchAll(/<(?:button|a)\b([^>]*)>/gi)) {
    const fullTag = m[0];
    const attrs = m[1] ?? "";
    if (/^<a\b/i.test(fullTag) && !/\brole\s*=\s*(?:"button"|'button'|button)\b/i.test(attrs)) {
      continue;
    }
    const styleMatch = attrs.match(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/i);
    if (!styleMatch) continue;
    let hm;
    heightRe.lastIndex = 0;
    while ((hm = heightRe.exec(styleMatch[2])) !== null) {
      const px = Number(hm[1]);
      if (Number.isFinite(px) && px > 0 && px < 40) {
        findings.push({
          ruleId: "ADVISORY_COMPACT_BUTTON_HEIGHT",
          severity: "warning",
          match: hm[0].trim(),
          message: `Compact button styled with height ${px}px (< 40px advisory floor)`,
        });
      }
    }
  }

  for (const styleMatch of content.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const rule of extractCssStyleRules(styleMatch[1] ?? "")) {
      const sel = rule.selector.toLowerCase();
      if (!/(?:\bbutton\b|\.btn\b|\[role=["']?button["']?\])/.test(sel)) continue;
      let hm;
      heightRe.lastIndex = 0;
      while ((hm = heightRe.exec(rule.body)) !== null) {
        const px = Number(hm[1]);
        if (Number.isFinite(px) && px > 0 && px < 40) {
          findings.push({
            ruleId: "ADVISORY_COMPACT_BUTTON_HEIGHT",
            severity: "warning",
            match: hm[0].trim(),
            message: `Button selector '${rule.selector}' explicitly sets height ${px}px (< 40px advisory floor)`,
          });
        }
      }
    }
  }
  return findings;
}

export function qcAntiSlopLinter(input = {}, ctx = {}) {
  let content = typeof input.content === "string" ? input.content : "";
  if (!content && input.filePath) {
    content = readJailedFile(ctx.rootDir, input.filePath);
  }
  const violations = [
    ...collectPatternMatches(content, JARGON_PATTERNS, "ANTI_SLOP_JARGON", "Internal engineering jargon exposed in UI"),
    ...collectPatternMatches(content, PLACEHOLDER_PATTERNS, "ANTI_SLOP_PLACEHOLDER", "Placeholder copy detected"),
    ...collectPatternMatches(content, CLICHE_PATTERNS, "ANTI_SLOP_CLICHE", "Generic AI marketing cliché detected"),
  ];
  const darkClassMatches = [...content.matchAll(/(?:^|[\s"'`])(dark:[^\s"'`<>]+)/g)].map((m) => m[1]);
  for (const m of darkClassMatches) {
    violations.push({
      ruleId: "FORBIDDEN_TAILWIND_DARK",
      severity: "error",
      match: m,
      message: `Forbidden Tailwind dark: override '${m}' (use semantic CSS variables instead)`,
    });
  }
  if (!input.allowRawHex) {
    const maskedContent = content.replace(/(?:\burl\(\s*['"]?|(?:href|xlink:href)\s*=\s*['"])#[^)'"\s>]+/gi, "");
    const rawHexMatches = maskedContent.match(/#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F])/g) ?? [];
    for (const m of rawHexMatches) {
      violations.push({
        ruleId: "RAW_HEX_COLOR",
        severity: "warning",
        match: m,
        message: `Raw hex color '${m}' detected outside token sheet`,
      });
    }
  }
  violations.push(
    ...collectAdvisoryHeadingDuplicates(content),
    ...collectAdvisoryPreOverflow(content),
    ...collectAdvisoryCompactButtons(content),
    ...collectRuntimeFxParityViolations(content)
  );
  const hardErrors = violations.filter((v) => v.severity === "error");
  const score = Math.max(0, Number((10 - hardErrors.length * 2.5 - (violations.length - hardErrors.length) * 0.5).toFixed(2)));
  return {
    tool: "qc-anti-slop-linter",
    passed: hardErrors.length === 0,
    violationCount: violations.length,
    errorCount: hardErrors.length,
    violations,
    score,
    hostUpgrade: resolveHostUpgrade("qc-anti-slop-linter", ctx.env),
  };
}

function boxesOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function qcLayoutOverflow(input = {}, ctx = {}) {
  const preset = input.preset ?? "desktop";
  const defaults = {
    desktop: { width: 1440, height: 900, checkVertical: false },
    mobile: { width: 390, height: 844, checkVertical: false },
    "slide-16-9": { width: 1280, height: 720, checkVertical: true },
  };
  const base = typeof preset === "string" && Object.hasOwn(defaults, preset) ? defaults[preset] : defaults.desktop;
  const width = Number(input.viewport?.width ?? base.width);
  const height = Number(input.viewport?.height ?? base.height);
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    throw new PathJailError(
      "INVALID_VIEWPORT",
      `viewport width (${String(input.viewport?.width)}) and height (${String(input.viewport?.height)}) must be finite positive numbers`
    );
  }
  const viewport = {
    width,
    height,
    checkVertical: input.viewport?.checkVertical ?? base.checkVertical,
  };
  const boxes = Array.isArray(input.boxes) ? input.boxes : [];
  const overflows = [];
  const overlaps = [];
  for (const box of boxes) {
    if (box.x < 0 || box.x + box.width > viewport.width) {
      overflows.push({ id: box.id, axis: "x", extent: box.x + box.width, limit: viewport.width });
    }
    if (viewport.checkVertical && (box.y < 0 || box.y + box.height > viewport.height)) {
      overflows.push({ id: box.id, axis: "y", extent: box.y + box.height, limit: viewport.height });
    }
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (boxes[i].layer === boxes[j].layer && boxesOverlap(boxes[i], boxes[j])) {
        overlaps.push({ a: boxes[i].id, b: boxes[j].id });
      }
    }
  }
  if (typeof input.html === "string") {
    for (const match of input.html.matchAll(/width\s*:\s*(\d+)px/gi)) {
      const px = Number(match[1]);
      if (px > viewport.width) {
        overflows.push({ id: "inline-css", axis: "x", extent: px, limit: viewport.width });
      }
    }
  }
  const issuesCount = overflows.length + overlaps.length;
  return {
    tool: "qc-layout-overflow",
    passed: issuesCount === 0,
    preset,
    viewport,
    overflows,
    overlaps,
    score: Math.max(0, Number((10 - issuesCount * 2.5).toFixed(2))),
    hostUpgrade: resolveHostUpgrade("qc-layout-overflow", ctx.env),
  };
}

export function qcChartAndData(input = {}, ctx = {}) {
  const charts = Array.isArray(input.charts) ? input.charts : [];
  const issues = [];
  for (const chart of charts) {
    const id = String(chart.id ?? "unnamed-chart");
    if (!chart.title || !String(chart.title).trim()) {
      issues.push({ chartId: id, ruleId: "CHART_MISSING_TITLE", message: "Chart requires an action-oriented title" });
    }
    if (!chart.ariaLabel && !chart.title) {
      issues.push({ chartId: id, ruleId: "CHART_MISSING_A11Y", message: "Chart requires ariaLabel or accessible title" });
    }
    const series = Array.isArray(chart.series) ? chart.series : [];
    if (series.length === 0) {
      issues.push({ chartId: id, ruleId: "CHART_EMPTY_SERIES", message: "Chart has no data series" });
    }
    if ((chart.type === "pie" || chart.type === "donut") && series.length > 6) {
      issues.push({ chartId: id, ruleId: "PIE_TOO_MANY_SLICES", message: `Pie/donut has ${series.length} slices (max 6)` });
    }
    for (const pt of series) {
      const val = typeof pt === "number" ? pt : pt?.value;
      if (typeof val !== "number" || !Number.isFinite(val)) {
        issues.push({ chartId: id, ruleId: "CHART_NON_FINITE_VALUE", message: "Chart contains non-finite data point" });
        break;
      }
    }
    if (!chart.unit && chart.type !== "pie" && chart.type !== "donut") {
      issues.push({ chartId: id, ruleId: "CHART_MISSING_UNIT", message: "Axis/metric unit must be explicitly declared" });
    }
  }
  return {
    tool: "qc-chart-and-data",
    passed: issues.length === 0,
    checkedCharts: charts.length,
    issues,
    score: Math.max(0, Number((10 - issues.length * 2).toFixed(2))),
    hostUpgrade: resolveHostUpgrade("qc-chart-and-data", ctx.env),
  };
}

export function qcSpecParity(input = {}, ctx = {}) {
  const required = {
    screens: input.requiredScreens ?? [],
    states: input.requiredStates ?? [],
    themeModes: input.requiredThemeModes ?? [],
    components: input.requiredComponents ?? [],
  };
  const actual = {
    screens: new Set(input.actualScreens ?? []),
    states: new Set(input.actualStates ?? []),
    themeModes: new Set(input.actualThemeModes ?? []),
    components: new Set(input.actualComponents ?? []),
  };
  const missing = {};
  let totalReq = 0;
  let totalCovered = 0;
  for (const key of Object.keys(required)) {
    const items = required[key];
    totalReq += items.length;
    const miss = items.filter((item) => !actual[key].has(item));
    totalCovered += items.length - miss.length;
    missing[key] = miss;
  }
  const parityRatio = totalReq === 0 ? 1 : Number((totalCovered / totalReq).toFixed(3));
  return {
    tool: "qc-spec-parity",
    passed: parityRatio >= 0.9,
    parityRatio,
    totalRequired: totalReq,
    totalCovered,
    missing,
    score: Number((parityRatio * 10).toFixed(2)),
    hostUpgrade: resolveHostUpgrade("qc-spec-parity", ctx.env),
  };
}

export function qcPopularCoverage(input = {}, ctx = {}) {
  const track = input.outputTrack === "presentation-16-9" ? "presentation-16-9" : "app-fe-ui";
  const catalogPath =
    track === "presentation-16-9"
      ? "catalogs/popular-components.deck.json"
      : "catalogs/popular-components.fe.json";
  const catalog = loadCatalog(catalogPath);
  const used = new Set((input.usedComponents ?? []).map((c) => String(c).toLowerCase()));
  const byId = new Map(catalog.components.map((c) => [c.id, c]));
  const aliasToId = new Map();
  for (const comp of catalog.components) {
    for (const alias of comp.aliases ?? []) {
      aliasToId.set(alias.toLowerCase(), comp.id);
    }
  }
  const matched = [];
  const customReinvented = [];
  for (const item of used) {
    if (byId.has(item)) {
      matched.push(item);
    } else if (aliasToId.has(item)) {
      customReinvented.push({ used: item, canonicalId: aliasToId.get(item) });
    }
  }
  const recommended = catalog.components.filter((c) => c.recommended).map((c) => c.id);
  const missingRecommended = recommended.filter((id) => !matched.includes(id));
  const coverageRatio = recommended.length === 0 ? 1 : Number(((recommended.length - missingRecommended.length) / recommended.length).toFixed(3));
  return {
    tool: "qc-popular-coverage",
    track,
    passed: coverageRatio >= 0.6 && customReinvented.length === 0,
    coverageRatio,
    matched,
    missingRecommended,
    customReinvented,
    score: Number((Math.max(0, coverageRatio * 10 - customReinvented.length * 1.5)).toFixed(2)),
    hostUpgrade: resolveHostUpgrade("qc-popular-coverage", ctx.env),
  };
}

function computeOverlapArea(a, b) {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

function extractAnimateCallBodies(html) {
  const bodies = [];
  const re = /\.animate\s*\(/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const start = m.index + m[0].length;
    let depth = 1;
    let quote = null;
    let i = start;
    while (i < html.length && depth > 0) {
      const ch = html[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
      i += 1;
    }
    bodies.push(html.slice(start, i));
  }
  return bodies;
}

function findForbiddenDisplayFont(computedDisplayFont, forbiddenList) {
  const fontTokens = String(computedDisplayFont)
    .split(",")
    .map((t) => t.trim().replace(/^["']+|["']+$/g, "").trim().toLowerCase())
    .filter(Boolean);
  for (const fontName of forbiddenList) {
    const target = String(fontName).trim().toLowerCase();
    if (!target) continue;
    if (target === "serif") {
      if (fontTokens.some((tok) => tok === "serif" || tok === "ui-serif")) {
        return fontName;
      }
      continue;
    }
    if (target === "ui-serif") {
      if (fontTokens.some((tok) => tok === "ui-serif")) {
        return fontName;
      }
      continue;
    }
    if (
      fontTokens.some(
        (tok) =>
          tok === target ||
          tok.split(/\s+/).includes(target) ||
          (target.includes(" ") && tok.includes(target))
      )
    ) {
      return fontName;
    }
  }
  return null;
}

export function qcLiveMotion(input = {}, ctx = {}) {
  const issues = [];
  const siblingCollisions = [];
  const siblingGroups = Array.isArray(input.siblingBoxes) ? input.siblingBoxes : [];

  for (const grp of siblingGroups) {
    const groupName = String(grp?.group ?? "siblings");
    const items = Array.isArray(grp?.items) ? grp.items : [];
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        const area = computeOverlapArea(a, b);
        if (area > 4) {
          const hit = {
            group: groupName,
            a: String(a.id ?? i),
            b: String(b.id ?? j),
            overlapAreaPx2: Number(area.toFixed(1)),
          };
          siblingCollisions.push(hit);
          issues.push({
            ruleId: "SIBLING_BBOX_COLLISION",
            severity: "P0",
            message: `Sibling elements '${hit.a}' and '${hit.b}' overlap (${hit.overlapAreaPx2}px^2) in '${groupName}'`,
            ...hit,
          });
        }
      }
    }
  }

  let html = null;
  if (typeof input.html === "string") {
    html = input.html;
  } else if (input.filePath) {
    if (!ctx.rootDir) {
      issues.push({
        ruleId: "MISSING_ROOT_DIR",
        severity: "P0",
        filePath: String(input.filePath),
        message: "filePath requires ctx.rootDir jail root",
      });
    } else {
      html = readJailedFile(ctx.rootDir, input.filePath);
    }
  }
  const computedHtmlSha = typeof html === "string" && html.length > 0 ? computeFileSha256(html) : null;

  if (typeof html === "string") {
    if (!/<link[^>]+rel\s*=\s*["']icon["']/i.test(html)) {
      issues.push({
        ruleId: "MISSING_FAVICON_DATA_URI",
        severity: "P1",
        message: "HTML document must declare <link rel=\"icon\" href=\"data:,\"> to prevent 404 console errors",
      });
    }
    const animateBodies = extractAnimateCallBodies(html);
    if (
      animateBodies.some((body) => /fill\s*:\s*["']both["']/i.test(body)) &&
      !/\.getAnimations\s*\(\)|\.cancel\s*\(/i.test(html)
    ) {
      issues.push({
        ruleId: "WAAPI_FILL_BOTH_BLANK_TRAP",
        severity: "P0",
        message: "WAAPI fill:'both' without explicit .cancel() risks occluding stacked slides in Chromium",
      });
    }
    if (!/prefers-reduced-motion/i.test(html)) {
      issues.push({
        ruleId: "MISSING_REDUCED_MOTION",
        severity: "P0",
        message: "Motion runtime must honor prefers-reduced-motion: reduce",
      });
    }
    if (typeof input.expectedSpineSha256 === "string" && input.expectedSpineSha256.trim().length > 0) {
      const sha = input.expectedSpineSha256.trim();
      if (!html.includes(sha)) {
        issues.push({
          ruleId: "SPINE_INHERITANCE_MISSING",
          severity: "P0",
          message: `Output HTML does not carry locked Wave 1 spineSha256 '${sha.slice(0, 12)}...'`,
        });
      }
    }
    if (/<script\b[^>]*type\s*=\s*["']module["'][^>]*>[\s\S]*?\bimport\b[\s\S]*?from\s*["']\.\.?\//i.test(html)) {
      issues.push({
        ruleId: "FILE_PROTOCOL_ES_MODULE_CORS_TRAP",
        severity: "P0",
        message: "Standalone HTML uses <script type='module'> with relative ES import, which browsers block under file:// CORS; use classic UMD/IIFE <script src='...'> instead",
      });
    }
  }

  // Tool-Call Receipt verification (observedReceipts array and/or .cowok-design/session-state.json)
  const requiredReceipts = Array.isArray(input.requireReceipts) ? input.requireReceipts : [];
  const observedSet = new Set(
    Array.isArray(input.observedReceipts) ? input.observedReceipts.map((r) => String(r)) : []
  );
  let sessionState = null;
  if (ctx.rootDir) {
    try {
      sessionState = JSON.parse(readJailedFile(ctx.rootDir, ".cowok-design/session-state.json"));
      for (const rec of sessionState?.receipts ?? []) {
        if (rec?.tool) observedSet.add(String(rec.tool));
      }
    } catch (err) {
      if (err instanceof PathJailError) throw err;
      // Ignore missing or corrupt optional session file in read-only audit; caught by missing receipt or verifyHmac check if required.
    }
  }
  const missingReceipts = requiredReceipts.filter((reqTool) => !observedSet.has(String(reqTool)));
  for (const miss of missingReceipts) {
    issues.push({
      ruleId: "MISSING_TOOL_RECEIPT",
      severity: "P0",
      tool: miss,
      message: `Required Wave/Tool receipt '${miss}' is missing from session state`,
    });
  }

  const hasSurfaceWaveReq = Boolean(input.requireSurfaceWaveReceipts && typeof input.requireSurfaceWaveReceipts === "object");
  const mustVerifyHmac = input.verifyHmac === true || hasSurfaceWaveReq;

  let hmacAudit = null;
  if (mustVerifyHmac) {
    hmacAudit = verifySessionReceipts(ctx.rootDir);
    if (!hmacAudit.valid || hmacAudit.receiptCount === 0) {
      issues.push({
        ruleId: "INVALID_RECEIPT_HMAC",
        severity: "P0",
        reason: hmacAudit.reason ?? "NO_SIGNED_RECEIPTS",
        invalidReceipts: hmacAudit.invalidReceipts ?? [],
        invalidResourceEvents: hmacAudit.invalidResourceEvents ?? [],
        message: `HMAC-SHA256 provenance verification failed (${hmacAudit.reason ?? "no signed receipts"})`,
      });
    }
  }

  const allReceipts = mustVerifyHmac
    ? (Array.isArray(hmacAudit?.verifiedReceipts) ? hmacAudit.verifiedReceipts : [])
    : (Array.isArray(sessionState?.receipts) ? sessionState.receipts : []);
  let scopedReceipts = allReceipts;

  if (hasSurfaceWaveReq) {
    const req = input.requireSurfaceWaveReceipts;
    scopedReceipts = allReceipts.filter((rec) => {
      if (req.surface && rec?.surface !== req.surface) return false;
      if (req.waveId && rec?.waveId !== req.waveId) return false;
      return true;
    });
    const reqTools = Array.isArray(req.requiredTools) ? req.requiredTools : [];
    const scopedToolSet = new Set(scopedReceipts.map((r) => String(r?.tool ?? "")));
    if (reqTools.length === 0 && scopedReceipts.length === 0) {
      issues.push({
        ruleId: "MISSING_WAVE_RECEIPT",
        severity: "P0",
        surface: req.surface ?? null,
        waveId: req.waveId ?? null,
        message: `No signed session receipts found for surface='${req.surface ?? "*"}' waveId='${req.waveId ?? "*"}'`,
      });
    }
    for (const reqTool of reqTools) {
      if (!scopedToolSet.has(String(reqTool))) {
        issues.push({
          ruleId: "MISSING_WAVE_RECEIPT",
          severity: "P0",
          tool: reqTool,
          surface: req.surface ?? null,
          waveId: req.waveId ?? null,
          message: `Missing wave receipt for tool '${reqTool}' on surface='${req.surface ?? "*"}' waveId='${req.waveId ?? "*"}'`,
        });
      }
    }
    const reqSha = typeof req.targetHtmlSha256 === "string" && req.targetHtmlSha256.trim() ? req.targetHtmlSha256.trim() : null;
    if (!reqSha && !computedHtmlSha) {
      issues.push({
        ruleId: "MISSING_TARGET_HTML",
        severity: "P0",
        surface: req.surface ?? null,
        waveId: req.waveId ?? null,
        message: "requireSurfaceWaveReceipts requires html, filePath, or targetHtmlSha256 to bind target freshness",
      });
    } else if (reqSha && computedHtmlSha && reqSha !== computedHtmlSha) {
      issues.push({
        ruleId: "STALE_TARGET_SHA256",
        severity: "P0",
        expectedTargetSha256: computedHtmlSha,
        providedTargetSha256: reqSha,
        message: `Provided targetHtmlSha256 '${reqSha.slice(0, 12)}...' does not match target HTML sha256 '${computedHtmlSha.slice(0, 12)}...'`,
      });
    }
    const expectedTargetSha = reqSha ?? computedHtmlSha;
    if (expectedTargetSha && scopedReceipts.length > 0 && !(reqSha && computedHtmlSha && reqSha !== computedHtmlSha)) {
      const hasMatchingSha = scopedReceipts.some((r) => r?.targetSha256 === expectedTargetSha);
      if (!hasMatchingSha) {
        issues.push({
          ruleId: "STALE_TARGET_SHA256",
          severity: "P0",
          expectedTargetSha256: expectedTargetSha,
          observedTargetSha256s: scopedReceipts.map((r) => r?.targetSha256 ?? null),
          message: `Wave receipts for surface='${req.surface ?? "*"}' do not match target HTML sha256 '${expectedTargetSha.slice(0, 12)}...'`,
        });
      }
    }
  }

  const skillsLoadedSet = new Set(
    mustVerifyHmac
      ? []
      : Array.isArray(sessionState?.skillsLoaded)
        ? sessionState.skillsLoaded.map(String)
        : []
  );
  const lessonsLoadedSet = new Set(
    mustVerifyHmac
      ? []
      : Array.isArray(sessionState?.lessonsLoaded)
        ? sessionState.lessonsLoaded.map(String)
        : []
  );
  if (mustVerifyHmac && Array.isArray(hmacAudit?.verifiedResourceEvents)) {
    for (const ev of hmacAudit.verifiedResourceEvents) {
      if (ev?.kind === "skill" && ev?.slug) skillsLoadedSet.add(String(ev.slug));
      if (ev?.kind === "lesson" && ev?.slug) lessonsLoadedSet.add(String(ev.slug));
    }
  }
  for (const rec of allReceipts) {
    if (Array.isArray(rec?.skillsLoaded)) {
      for (const s of rec.skillsLoaded) skillsLoadedSet.add(String(s));
    }
    if (Array.isArray(rec?.lessonsLoaded)) {
      for (const l of rec.lessonsLoaded) lessonsLoadedSet.add(String(l));
    }
  }

  if (typeof input.minSkillsLoaded === "number" && skillsLoadedSet.size < input.minSkillsLoaded) {
    issues.push({
      ruleId: "INSUFFICIENT_SKILL_COVERAGE",
      severity: "P0",
      observed: skillsLoadedSet.size,
      required: input.minSkillsLoaded,
      message: `Loaded ${skillsLoadedSet.size} skills, below required minimum ${input.minSkillsLoaded}`,
    });
  }
  if (typeof input.minLessonsLoaded === "number" && lessonsLoadedSet.size < input.minLessonsLoaded) {
    issues.push({
      ruleId: "INSUFFICIENT_LESSON_COVERAGE",
      severity: "P0",
      observed: lessonsLoadedSet.size,
      required: input.minLessonsLoaded,
      message: `Loaded ${lessonsLoadedSet.size} craft lessons, below required minimum ${input.minLessonsLoaded}`,
    });
  }
  if (input.requireMcpTransport === true) {
    const transportReceipts = scopedReceipts.length > 0 ? scopedReceipts : allReceipts;
    const mcpReceipts = transportReceipts.filter((r) => r?.transport === "mcp-stdio");
    const nonMcpReceipts = transportReceipts.filter((r) => r?.transport !== "mcp-stdio");
    if (mcpReceipts.length === 0 || nonMcpReceipts.length > 0) {
      issues.push({
        ruleId: "NON_MCP_TRANSPORT",
        severity: "P0",
        mcpCount: mcpReceipts.length,
        nonMcpCount: nonMcpReceipts.length,
        message: "Provenance requires real MCP stdio transport ('mcp-stdio') for all scoped tool receipts",
      });
    }
  }

  // Optional live Chromium metrics gating (M-LIVE-01..04)
  if (input.liveMetrics && typeof input.liveMetrics === "object") {
    const lm = input.liveMetrics;
    const consoleErrCount = Array.isArray(lm.consoleErrors) ? lm.consoleErrors.length : 0;
    const pageErrCount = Array.isArray(lm.pageErrors) ? lm.pageErrors.length : 0;
    if (consoleErrCount > 0 || pageErrCount > 0) {
      issues.push({
        ruleId: "LIVE_CONSOLE_OR_PAGE_ERROR",
        severity: "P0",
        message: `Live browser recorded ${consoleErrCount} console errors and ${pageErrCount} page errors`,
      });
    }
    const maxOverflow = Number(lm.horizontalOverflowPx ?? 0);
    if (maxOverflow > 0) {
      issues.push({
        ruleId: "LIVE_HORIZONTAL_OVERFLOW",
        severity: "P0",
        message: `Live viewport overflow detected (${maxOverflow}px > 0px)`,
      });
    }
    if (lm.motionDeltas && typeof lm.motionDeltas === "object") {
      for (const [k, v] of Object.entries(lm.motionDeltas)) {
        if (v === false) {
          issues.push({
            ruleId: "DEAD_MOTION_DELTA",
            severity: "P0",
            probe: k,
            message: `Live interactive motion probe '${k}' returned false`,
          });
        }
      }
    }
    if (lm.requireLiveAmbient === true && !(Number(lm.idlePixelDelta) > 0)) {
      issues.push({
        ruleId: "STATIC_DEAD_SURFACE_IDLE_DELTA_ZERO",
        severity: "P0",
        idlePixelDelta: Number(lm.idlePixelDelta ?? 0),
        message: "Live ambient surface required but idlePixelDelta <= 0",
      });
    }
    const hasForbiddenFonts = Array.isArray(lm.forbiddenDisplayFonts) && lm.forbiddenDisplayFonts.length > 0;
    const computedFont = typeof lm.computedDisplayFont === "string" ? lm.computedDisplayFont.trim() : "";
    if (hasForbiddenFonts && !computedFont) {
      issues.push({
        ruleId: "MISSING_COMPUTED_DISPLAY_FONT",
        severity: "P0",
        message: "liveMetrics.forbiddenDisplayFonts requires a non-empty computedDisplayFont observation",
      });
    } else if (computedFont) {
      const forbiddenList = hasForbiddenFonts
        ? lm.forbiddenDisplayFonts.map((f) => String(f).trim()).filter(Boolean)
        : ["Georgia", "Times New Roman", "Times", "ui-serif"];
      const matchedForbidden = findForbiddenDisplayFont(computedFont, forbiddenList);
      if (matchedForbidden) {
        issues.push({
          ruleId: "FORBIDDEN_DISPLAY_FONT",
          severity: "P0",
          computedDisplayFont: lm.computedDisplayFont,
          forbiddenMatch: matchedForbidden,
          message: `Computed display font '${lm.computedDisplayFont}' matched forbidden font '${matchedForbidden}'`,
        });
      }
    }
    if (lm.expectedBrandHueDeg !== undefined && lm.expectedBrandHueDeg !== null) {
      const obsRaw = lm.observedBrandHueDeg;
      const obsNum =
        typeof obsRaw === "boolean" || (typeof obsRaw === "string" && obsRaw.trim() === "")
          ? NaN
          : Number(obsRaw);
      const expNum = Number(lm.expectedBrandHueDeg);
      if (obsRaw === undefined || obsRaw === null || !Number.isFinite(obsNum)) {
        issues.push({
          ruleId: "MISSING_OBSERVED_BRAND_HUE",
          severity: "P0",
          expectedBrandHueDeg: lm.expectedBrandHueDeg,
          message: "liveMetrics.expectedBrandHueDeg requires a finite numeric observedBrandHueDeg",
        });
      } else if (Number.isFinite(expNum)) {
        const a = ((obsNum % 360) + 360) % 360;
        const b = ((expNum % 360) + 360) % 360;
        const rawDiff = Math.abs(a - b);
        const hueDelta = Math.min(rawDiff, 360 - rawDiff);
        const maxHueDelta = Number.isFinite(Number(lm.maxHueDeltaDeg)) ? Number(lm.maxHueDeltaDeg) : 12;
        if (hueDelta > maxHueDelta) {
          issues.push({
            ruleId: "BRAND_HUE_DRIFT",
            severity: "P0",
            observedBrandHueDeg: obsNum,
            expectedBrandHueDeg: expNum,
            hueDeltaDeg: Number(hueDelta.toFixed(2)),
            maxHueDeltaDeg: maxHueDelta,
            message: `Observed brand hue ${a.toFixed(1)}° drifted ${hueDelta.toFixed(1)}° from expected ${b.toFixed(1)}° (max ${maxHueDelta}°)`,
          });
        }
      }
    }
    if (lm.shannonEntropy !== undefined && lm.shannonEntropy !== null) {
      const entropy = Number(lm.shannonEntropy);
      if (!Number.isFinite(entropy) || entropy < 2.5) {
        issues.push({
          ruleId: "BLANK_OR_LOW_ENTROPY_FRAME",
          severity: "P0",
          shannonEntropy: lm.shannonEntropy,
          message: `Live frame Shannon entropy ${entropy} is below minimum 2.5`,
        });
      }
    }
    if (typeof lm.domShaBefore === "string" && typeof lm.domShaAfter === "string" && lm.domShaBefore === lm.domShaAfter) {
      issues.push({
        ruleId: "NO_DOM_MUTATION_OBSERVED",
        severity: "P0",
        domShaBefore: lm.domShaBefore,
        domShaAfter: lm.domShaAfter,
        message: "Interactive probe completed with identical DOM SHA-256 before and after action",
      });
    }
    if (
      lm.buttonExhaustivePass === false ||
      (Number(lm.buttonChecksTotal) > 0 && Number(lm.buttonChecksPassed ?? 0) < Number(lm.buttonChecksTotal))
    ) {
      issues.push({
        ruleId: "BUTTON_EXHAUSTIVE_FAIL",
        severity: "P0",
        buttonChecksTotal: lm.buttonChecksTotal ?? null,
        buttonChecksPassed: lm.buttonChecksPassed ?? null,
        message: "Exhaustive interactive button/control crawl failed one or more controls",
      });
    }
    if (lm.causalPendingBlocked === true || lm.causalStatus === "PENDING_BLOCKED") {
      issues.push({
        ruleId: "CAUSAL_PENDING_BLOCKED",
        severity: "P0",
        message: "Live causal gate is PENDING_BLOCKED and cannot pass handoff verification",
      });
    }
  }

  const videoArtifacts = Array.isArray(input.videoArtifacts)
    ? input.videoArtifacts
    : Array.isArray(input.liveMetrics?.videoArtifacts)
      ? input.liveMetrics.videoArtifacts
      : [];
  for (const vid of videoArtifacts) {
    const vidPath = typeof vid === "string" ? vid : String(vid?.path ?? vid?.file ?? "");
    if (vidPath && !/\.webm(?:$|[?#])/i.test(vidPath)) {
      issues.push({
        ruleId: "NON_WEBM_VIDEO_EVIDENCE",
        severity: "P0",
        videoArtifact: vidPath,
        message: `Live verification video evidence must use .webm format, got '${vidPath}'`,
      });
    }
  }

  if (input.requireForensicGates === true) {
    const lm = input.liveMetrics && typeof input.liveMetrics === "object" ? input.liveMetrics : {};
    if (lm.shannonEntropy === undefined || lm.shannonEntropy === null) {
      issues.push({
        ruleId: "MISSING_SHANNON_ENTROPY",
        severity: "P0",
        message: "Forensic gate requires liveMetrics.shannonEntropy >= 2.5",
      });
    }
    if (typeof lm.domShaBefore !== "string" || typeof lm.domShaAfter !== "string") {
      issues.push({
        ruleId: "MISSING_DOM_MUTATION_HASH",
        severity: "P0",
        message: "Forensic gate requires liveMetrics.domShaBefore and liveMetrics.domShaAfter",
      });
    }
    if (lm.buttonExhaustivePass !== true) {
      issues.push({
        ruleId: "BUTTON_EXHAUSTIVE_FAIL",
        severity: "P0",
        message: "Forensic gate requires liveMetrics.buttonExhaustivePass === true",
      });
    }
    if (lm.causalPendingBlocked === true) {
      issues.push({
        ruleId: "CAUSAL_PENDING_BLOCKED",
        severity: "P0",
        message: "Forensic gate failed: causalPendingBlocked is true",
      });
    }
  }

  let motionAuditResult = null;
  if (Array.isArray(input.traceFrames) && input.traceFrames.length > 0) {
    const expanded = expandTraceFrames(input.traceFrames);
    const analysis = analyzeMotionFrames(expanded, typeof input.actFrame === "number" ? input.actFrame : -1);
    motionAuditResult = { ...analysis, ...scoreMotionReport(analysis.issues) };
    if (motionAuditResult.status === "FAIL") {
      issues.push({
        ruleId: "MOTION_TRACE_AUDIT_FAIL",
        severity: motionAuditResult.blockerCount > 0 ? "P0" : "P1",
        score: motionAuditResult.score,
        blockerCount: motionAuditResult.blockerCount,
        message: `Motion trace audit scored ${motionAuditResult.score}/100 with ${motionAuditResult.blockerCount} blocker(s)`,
      });
    }
  }
  let easingCheckResult = null;
  if (Array.isArray(input.easingSample) && input.easingSample.length >= 4) {
    easingCheckResult = classifyEasingCurve(input.easingSample);
  }

  return {
    tool: "qc-live-motion",
    passed: issues.length === 0,
    score: Math.max(0, Number((10 - issues.length * 2.5).toFixed(2))),
    issues,
    siblingCollisions,
    receiptAudit: {
      required: requiredReceipts,
      observed: Array.from(observedSet),
      missing: missingReceipts,
      skillsLoadedCount: skillsLoadedSet.size,
      lessonsLoadedCount: lessonsLoadedSet.size,
    },
    ...(hmacAudit ? { hmacAudit: { valid: hmacAudit.valid, receiptCount: hmacAudit.receiptCount, verifiedCount: hmacAudit.verifiedCount } } : {}),
    ...(motionAuditResult ? { motionAudit: motionAuditResult } : {}),
    ...(easingCheckResult ? { easingCheck: easingCheckResult } : {}),
    hostUpgrade: resolveHostUpgrade("qc-live-motion", ctx.env),
  };
}

function extractKeyframeBodies(cssText) {
  const lower = String(cssText || "").toLowerCase();
  const bodies = [];
  let cursor = 0;
  while (true) {
    const idx = lower.indexOf("@keyframes", cursor);
    if (idx === -1) break;
    const open = lower.indexOf("{", idx);
    if (open === -1) break;
    let depth = 1;
    let pos = open + 1;
    while (pos < lower.length && depth > 0) {
      if (lower[pos] === "{") depth += 1;
      else if (lower[pos] === "}") depth -= 1;
      pos += 1;
    }
    bodies.push(lower.slice(open, pos));
    cursor = Math.max(pos, idx + 10);
  }
  return bodies;
}

function isRemoteCdnUrl(rawUrl) {
  const u = String(rawUrl ?? "").trim().toLowerCase();
  if (!u || u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("#")) return false;
  if (u.startsWith("//")) return !u.startsWith("//127.0.0.1") && !u.startsWith("//localhost");
  if (u.startsWith("https://") || u.startsWith("http://")) {
    return !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(u);
  }
  return false;
}

function stripTagBlocks(lowerHtml, openPrefix, closeTag) {
  let out = "";
  let cursor = 0;
  while (true) {
    const idx = lowerHtml.indexOf(openPrefix, cursor);
    if (idx === -1) break;
    out += lowerHtml.slice(cursor, idx);
    const end = lowerHtml.indexOf(closeTag, idx);
    if (end === -1) {
      cursor = lowerHtml.length;
      break;
    }
    cursor = end + closeTag.length;
  }
  return out + lowerHtml.slice(cursor);
}

function extractSplitSubtree(strippedLower, openStart) {
  const openEnd = strippedLower.indexOf(">", openStart);
  if (openEnd === -1) return strippedLower.slice(openStart);
  const tagName = strippedLower.slice(openStart + 1, openEnd).split(/[\s/]/)[0] || "";
  if (!tagName || strippedLower[openEnd - 1] === "/") return strippedLower.slice(openStart, openEnd + 1);
  const openTok = `<${tagName}`;
  const closeTok = `</${tagName}`;
  let depth = 1;
  let cursor = openEnd + 1;
  while (cursor < strippedLower.length && depth > 0) {
    const nextO = strippedLower.indexOf(openTok, cursor);
    const nextC = strippedLower.indexOf(closeTok, cursor);
    if (nextO !== -1 && (nextC === -1 || nextO < nextC)) {
      const ch = strippedLower[nextO + openTok.length] || " ";
      if (/[\s>/]/.test(ch)) depth += 1;
      cursor = nextO + openTok.length;
    } else if (nextC !== -1) {
      depth -= 1;
      const gt = strippedLower.indexOf(">", nextC);
      cursor = gt === -1 ? strippedLower.length : gt + 1;
      if (depth === 0) return strippedLower.slice(openStart, cursor);
    } else break;
  }
  return strippedLower.slice(openStart);
}

function detectWebglAndFallbackIssues(lower, strippedHtml, issues) {
  const compactLower = lower.replace(/\s+/g, "");
  const webglMatches = compactLower.match(/getcontext\(['"]webgl2?['"]/g) ?? [];
  if (webglMatches.length > 2) {
    issues.push({
      ruleId: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
      severity: "error",
      match: `${webglMatches.length} WebGL contexts`,
      message: `More than 2 active WebGL contexts (${webglMatches.length}) detected without fallback guard (R49).`,
    });
  } else if (
    webglMatches.length > 0 &&
    !lower.includes("webglcontextlost") &&
    !lower.includes("disconnectedcallback") &&
    !lower.includes("dispose(")
  ) {
    issues.push({
      ruleId: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
      severity: "error",
      match: "missing webgl cleanup",
      message: "WebGL canvas usage lacks webglcontextlost, disconnectedCallback, or dispose() cleanup handler (R49).",
    });
  }
  for (const tag of ["cowok-glass", "cowok-ascii", "cowok-relight", "cowok-cutout", "cowok-morph", "cowok-shimmer", "cowok-parallax"]) {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
    for (const m of strippedHtml.matchAll(re)) {
      if (!m[0].includes("<img") && !m[0].includes("data-fallback")) {
        issues.push({
          ruleId: "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
          severity: "error",
          match: `<${tag}>`,
          message: `<${tag}> wrapper lacks progressive <img> or data-fallback light-DOM content (R49).`,
        });
        return;
      }
    }
  }
}

function detectSplitTextIssues(strippedHtml, issues) {
  let cursor = 0;
  while (true) {
    const tagStart = strippedHtml.indexOf("<", cursor);
    if (tagStart === -1) break;
    const tagEnd = strippedHtml.indexOf(">", tagStart);
    if (tagEnd === -1) break;
    const openTag = strippedHtml.slice(tagStart, tagEnd + 1);
    if (!openTag.startsWith("</") && /(?:split-char|split-word|data-split-text|data-split-unit)/.test(openTag)) {
      const subtree = extractSplitSubtree(strippedHtml, tagStart);
      const hasSr = subtree.includes("aria-label") || subtree.includes("cowok-sr") || subtree.includes("sr-only");
      const hasHidden = subtree.includes('aria-hidden="true"') || subtree.includes("aria-hidden='true'");
      if (!hasSr || !hasHidden) {
        issues.push({
          ruleId: "R50_TEXT_SPLIT_A11Y_PARITY",
          severity: "warning",
          match: "split-text",
          message: "Split-text animation markup lacks aria-label/.cowok-sr text or aria-hidden=\"true\" span parity (R50).",
        });
        return;
      }
    }
    cursor = tagEnd + 1;
  }
}

function collectRuntimeFxParityViolations(content) {
  const issues = [];
  const src = String(content || "");
  const lower = src.toLowerCase();
  const strippedHtml = stripTagBlocks(stripTagBlocks(lower, "<style", "</style>"), "<script", "</script>");
  const hasBackdrop = /(?:^|[\s;{])(?:-webkit-)?backdrop-filter\s*:/i.test(lower);
  const hasRootFilterTrap =
    /(?:^|[\s;{])filter\s*:\s*blur\s*\(\s*0(?:px)?\s*\)/i.test(lower) ||
    /(?:^|[\s;{])will-change\s*:\s*[^;}]*\bfilter\b/i.test(lower);
  if (hasBackdrop && hasRootFilterTrap) {
    issues.push({
      ruleId: "R48_CSS_BACKDROP_ROOT_TRAP",
      severity: "error",
      match: "filter: blur(0px) / will-change: filter",
      message: "Ancestor/root sets filter: blur(0px) or will-change: filter alongside backdrop-filter descendant (R48).",
    });
  }
  detectWebglAndFallbackIssues(lower, strippedHtml, issues);
  detectSplitTextIssues(strippedHtml, issues);
  const kfBodies = extractKeyframeBodies(src);
  if (kfBodies.some((body) => /(?:^|[\s;{])(?:top|left|right|bottom|width|height|margin|padding)\s*:/i.test(body))) {
    issues.push({
      ruleId: "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
      severity: "warning",
      match: "layout-thrashing @keyframes",
      message: "@keyframes animates layout-thrashing box geometry instead of transform/opacity (R51).",
    });
  }
  const tagRe = /<(script|link)\b([^>]*)>/gi;
  for (const m of src.matchAll(tagRe)) {
    const tagName = m[1].toLowerCase();
    const attrs = m[2];
    const isAssetLink = tagName === "script" || /\brel\s*=\s*["']?(?:stylesheet|modulepreload)\b/i.test(attrs);
    if (!isAssetLink) continue;
    const urlMatch = attrs.match(/\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const url = urlMatch ? (urlMatch[1] ?? urlMatch[2] ?? "") : "";
    if (isRemoteCdnUrl(url)) {
      issues.push({
        ruleId: "R52_EXTERNAL_CDN_EGRESS_GUARD",
        severity: "error",
        match: url,
        message: "External CDN <script>/<link> egress detected in offline/air-gapped artifact (R52).",
      });
      break;
    }
  }
  const styleText = Array.from(lower.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi), (m) => m[1]).join("\n");
  const hasActiveCssAnim = /animation\s*:\s*(?!none\b)[^;}]*(?:infinite|ease|linear|\d+m?s)/i.test(styleText) || kfBodies.length > 0;
  const hasReducedMotionGuard = /@media\s*\([^)]*prefers-reduced-motion\s*:\s*reduce\s*\)/.test(styleText);
  if (hasActiveCssAnim && !hasReducedMotionGuard) {
    issues.push({
      ruleId: "R53_REDUCED_MOTION_ACTIVE_GUARD",
      severity: "error",
      match: "missing prefers-reduced-motion override",
      message: "Active CSS motion lacks @media (prefers-reduced-motion: reduce) pause/reset override (R53).",
    });
  }
  const hasFixedTallHero = (styleText.includes(".hero") && /min-height\s*:\s*(?:9\d\d|[1-9]\d{3,})px/.test(styleText)) ||
    (/min-height\s*:\s*900px/.test(styleText) && !styleText.includes("max-height"));
  if (hasFixedTallHero) {
    issues.push({
      ruleId: "R54_SHORT_WIDE_VIEWPORT_FIT",
      severity: "error",
      match: "min-height >= 900px on hero",
      message: "Hero container locks tall fixed min-height (>=900px), pushing CTA below 1280x720 fold (R54).",
    });
  }
  return issues;
}

export function qcFxRuntimeParity(input = {}, ctx = {}) {
  let content =
    typeof input.content === "string"
      ? input.content
      : typeof input.html === "string"
        ? input.html
        : "";
  if (!content && input.filePath) {
    content = readJailedFile(ctx.rootDir, input.filePath);
  }
  const issues = collectRuntimeFxParityViolations(content);
  const errors = issues.filter((i) => i.severity === "error");
  return {
    tool: "qc-fx-runtime-parity",
    passed: errors.length === 0,
    issueCount: issues.length,
    errorCount: errors.length,
    issues,
    rulesChecked: [
      "R48_CSS_BACKDROP_ROOT_TRAP",
      "R49_CANVAS_WEBGL_CLEANUP_AND_FALLBACK",
      "R50_TEXT_SPLIT_A11Y_PARITY",
      "R51_GPU_ONLY_MOTION_PROPERTY_LINT",
      "R52_EXTERNAL_CDN_EGRESS_GUARD",
      "R53_REDUCED_MOTION_ACTIVE_GUARD",
      "R54_SHORT_WIDE_VIEWPORT_FIT",
    ],
    hostUpgrade: resolveHostUpgrade("qc-fx-runtime-parity", ctx.env),
  };
}

export const QC_TOOL_REGISTRY = {
  "qc-a11y-contrast": qcA11yContrast,
  "qc-anti-slop-linter": qcAntiSlopLinter,
  "qc-layout-overflow": qcLayoutOverflow,
  "qc-chart-and-data": qcChartAndData,
  "qc-spec-parity": qcSpecParity,
  "qc-popular-coverage": qcPopularCoverage,
  "qc-live-motion": qcLiveMotion,
  "qc-fx-runtime-parity": qcFxRuntimeParity,
};
