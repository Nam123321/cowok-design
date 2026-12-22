#!/usr/bin/env node
/**
 * Clean-room merge of komako-workshop/stringers (MIT) mobile-verified DESIGN.md catalog
 * into packages/design-craft/catalogs/design-systems/ while preserving VoltAgent/awesome-design-md
 * as the primary source for overlapping slugs.
 *
 * Also fixes category drift (word-boundary regex for `ai`, expanded `consumer`/`hardware`)
 * and adds explicit `platforms` ("web" | "mobile" | "cross") metadata to every entry.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const DS_ROOT = path.join(WORKSPACE_ROOT, "packages", "design-craft", "catalogs", "design-systems");
const INDEX_PATH = path.join(DS_ROOT, "index.json");
const SLICES_PATH = path.join(DS_ROOT, "slices.json");
const MD_DIR = path.join(DS_ROOT, "md");
const THIRD_PARTY_PATH = path.join(WORKSPACE_ROOT, "packages", "design-craft", "THIRD_PARTY_NOTICES.md");

const DEFAULT_STRINGERS_DIR = path.join(
  WORKSPACE_ROOT,
  "_iwish-output",
  "adhoc-workspace",
  "scratch",
  "rd-build",
  "stringers",
  "design-md",
);
const STRINGERS_DIR = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_STRINGERS_DIR;
const STRINGERS_SHA = process.argv[3] || "a15c61f7c150f70805514667e2d293d1beaabb7b";

const CROSS_PLATFORM_SLUGS = new Set([
  "airbnb", "apple", "arc", "cash-app", "chatgpt", "claude", "coinbase",
  "discord", "duolingo", "figma", "linear-app", "notion", "pinterest",
  "revolut", "shopify", "spotify", "stripe", "uber", "wise", "oura",
]);

function normalizeSlug(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function titleFromSlug(slug) {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => (/^(ai|ui|ux|bmw|dji|bbc|ana|cos|a24|r\d+)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

function parseHexLuminance(hex) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  const toLin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * toLin(parseInt(clean.slice(0, 2), 16)) +
    0.7152 * toLin(parseInt(clean.slice(2, 4), 16)) +
    0.0722 * toLin(parseInt(clean.slice(4, 6), 16))
  );
}

function wcagContrast(h1, h2) {
  const l1 = parseHexLuminance(h1);
  const l2 = parseHexLuminance(h2);
  if (l1 === null || l2 === null) return 0;
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pickOnPrimary(primaryHex) {
  return wcagContrast(primaryHex, "#ffffff") >= wcagContrast(primaryHex, "#111827") ? "#ffffff" : "#111827";
}

function inferCategoryFixed(slug, textLower) {
  if (/\b(?:stripe|coinbase|binance|chase|kraken|revolut|wise|mercury|brex|ramp|robinhood|1win|paypal|square|plaid|cash-app|mastercard|visa|monzo|nubank|klarna|affirm|amex|fidelity|sofi|wealthfront|chime|venmo|nerdwallet)\b/.test(slug)) {
    return "fintech";
  }
  if (/\b(?:vercel|linear|supabase|sentry|algolia|clickhouse|databricks|circleci|bitbucket|gitlab|github|raycast|warp|expo|resend|posthog|grafana|datadog|planetscale|cloudflare|hashicorp|docker|kubernetes|terraform|mongodb|redis|svelte|nextjs|astro|prisma|neon|turso|fly|render|railway|postman|bun|deno|vite)\b/.test(slug)) {
    return "devtools";
  }
  if (/\b(?:anthropic|claude|openai|chatgpt|cohere|deepseek|mistral|perplexity|hugging|huggingface|character|midjourney|runway|elevenlabs|replicate|cursor|windsurf|v0|bolt|lovable|gemini|grok|gamma|minimax|suno|kling|luma|pika|jasper|copy-ai|scale|xai)\b/.test(slug)) {
    return "ai";
  }
  if (/\b(?:bmw|bugatti|tesla|porsche|ferrari|lamborghini|audi|mercedes|volvo|polestar|rivian|lucid|dji|alfa-romeo|aston-martin|ducati|bianchi|brompton|braun|dyson|balmuda|bang-olufsen|bowers-wilkins|audio-technica|canon|leica|sony|analogue|teenage-engineering|nothing|garmin|oura|dell|nintendo|playstation|casio|polaroid|hasselblad|panasonic|nikon|fujifilm|bose|sennheiser|marshall|keychron|apple-watch|whoop)\b/.test(slug)) {
    return "automotive-hardware";
  }
  if (/\b(?:airbnb|uber|lyft|doordash|instacart|shopify|nike|apple|adidas|zara|ikea|target|amazon|ebay|etsy|spotify|netflix|duolingo|pinterest|calm|headspace|day-one|darkroom|bear|be-real|alo-yoga|aesop|byredo|diptyque|blue-bottle|arabica|ace-hotel|aman|edition-hotels|acne-studios|bottega-veneta|celine|comme-des-garcons|converse|cos|carhartt|dr-martens|birkenstock|arcteryx|asics|bell-roy|away|artek|allbirds|patagonia|lululemon|strava|peloton|glossier|warby|muji|uniqlo|rimowa|montblanc|tiffany|hermes|gucci|prada|rolex|omega|starbucks|chipotle|sweetgreen|whole-foods|goodreads|letterboxd|soundcloud|bilibili|tiktok|instagram|snapchat|whatsapp|telegram|youtube|twitch|vsco|halide|flighty|things|fantastical|craft|amie|daylight|cosmos|a24|criterion|ableton|darkroom|fitness|health)\b/.test(slug)) {
    return "consumer";
  }
  if (/\b(?:aljazeera|nytimes|bloomberg|economist|medium|substack|guardian|verge|wired|monocle|bbc|dazed|032c|kinfolk|cereal|vogue|gq|new-yorker|wsj|ft|reuters|ap-news|national-geographic|pitchfork)\b/.test(slug)) {
    return "editorial";
  }
  if (/\b(?:notion|figma|airtable|basecamp|cal|cal-com|loom|miro|asana|jira|confluence|slack|zoom|dropbox|intercom|zendesk|hubspot|salesforce|webflow|framer|pitch|1password|arc|superhuman|mixpanel|amplitude|segment|zapier|make|monday|clickup|trello|coda|obsidian|roam|todoist|cron|reclaim|retell|granola|deloitte|mckinsey|palantir|snowflake|documents|discord)\b/.test(slug)) {
    return "saas-workspace";
  }
  // Word-boundary body fallback (fixes `ai` matching "detail", "container", "domain", etc.)
  if (/\b(?:developer|api|sdk|cli|terminal|database|infrastructure)\b/.test(textLower)) return "devtools";
  if (/\b(?:llm|inference|generative ai|ai assistant|ai model|foundation model|machine learning)\b/.test(textLower)) return "ai";
  if (/\b(?:payment|bank|banking|crypto|trading|wallet|ledger|fintech|brokerage)\b/.test(textLower)) return "fintech";
  if (/\b(?:app store|consumer|lifestyle|wellness|meditation|journal|fashion|luxury|coffee|hotel|retail|sneaker|camera|music|podcast|fitness|habit)\b/.test(textLower)) return "consumer";
  if (/\b(?:magazine|newspaper|journalism|editorial publication)\b/.test(textLower)) return "editorial";
  return "saas-workspace";
}

function sanitizeMd(raw) {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\/Users\/[^\s)'"`]+/g, "/workspace/project")
    .replace(/@cowok-design\//g, "design-craft/");
}

function extractHexPalette(raw) {
  const hexes = [];
  const named = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const kv = line.match(/^\s*(?:[-*]\s*)?[`"']?([a-z][a-z0-9_-]*)[`"']?\s*[:=|]\s*[`"']?(#[0-9a-f]{6})\b/i);
    if (kv) {
      const k = kv[1].toLowerCase();
      const v = kv[2].toLowerCase();
      if (!named[k]) named[k] = v;
    }
    const allMatches = line.match(/#[0-9a-f]{6}\b/gi) || [];
    for (const m of allMatches) {
      const low = m.toLowerCase();
      if (!hexes.includes(low)) hexes.push(low);
    }
  }
  const pick = (...keys) => keys.map((k) => named[k]).find(Boolean) || null;
  const bg = pick("canvas", "background", "bg", "ground", "paper", "night", "base") || hexes[0] || "#f8f9fa";
  const bgLum = parseHexLuminance(bg) ?? 0.9;
  const isDark = bgLum < 0.35;
  const surface = pick("surface", "card", "ground", "panel", "elevated", "deep") || (isDark ? "#1c1f24" : "#ffffff");
  const text = pick("ink", "text", "foreground", "fg", "text-primary", "on-surface") || (isDark ? "#f3f4f6" : "#111827");
  const muted = pick("ink-2", "ink-3", "muted", "text-secondary", "secondary-text", "subtle") || (isDark ? "#9ca3af" : "#6b7280");
  const hairline = pick("hairline", "border", "line", "divider", "stroke", "rule") || (isDark ? "#2d3139" : "#e5e7eb");
  const primary = pick("accent", "primary", "brand", "cta", "action", "signal", "glow", "key") || hexes.find((h) => h !== bg && h !== surface && h !== text) || "#2563eb";
  const onPrimary = pickOnPrimary(primary);
  const mode = isDark ? "dark" : "light";
  const swatches = [
    { role: "canvas", hex: bg },
    { role: "surface", hex: surface },
    { role: "primary", hex: primary },
    { role: "ink", hex: text },
    { role: "muted", hex: muted },
    { role: "hairline", hex: hairline },
  ];
  return {
    mode,
    palette: {
      primaryHex: primary,
      backgroundHex: bg,
      surfaceHex: surface,
      textHex: text,
      accentHex: primary,
      onPrimaryHex: onPrimary,
      mutedHex: muted,
      hairlineHex: hairline,
      swatches,
      modePalettes: {
        [mode]: {
          backgroundHex: bg,
          surfaceHex: surface,
          textHex: text,
          mutedHex: muted,
          hairlineHex: hairline,
          primaryHex: primary,
          onPrimaryHex: onPrimary,
          accentTextHex: primary,
        },
      },
    },
  };
}

function extractTypography(raw) {
  const fontRe = /\b(SF Pro(?: Display| Text| Rounded)?|Inter|Geist|JetBrains Mono|IBM Plex (?:Sans|Mono)|Plus Jakarta Sans|DM Sans|Manrope|Satoshi|Space Grotesk|Playfair Display|Instrument Serif|Newsreader|Fraunces|Lora|Merriweather|Helvetica Neue|Neue Haas Grotesk|Roboto|Noto Sans|Avenir|Futura|Baskerville|Garamond|Circular|Söhne|Soehne|DIN|Univers|Graphik|Styrene|Tiempos|PP Neue Montreal|Mona Sans|Hubot Sans)\b/gi;
  const found = [];
  for (const m of raw.matchAll(fontRe)) {
    const val = m[1];
    if (!found.some((x) => x.toLowerCase() === val.toLowerCase())) found.push(val);
    if (found.length >= 4) break;
  }
  const headingFont = found[0] || "SF Pro Display, -apple-system, BlinkMacSystemFont, sans-serif";
  const bodyFont = found[1] || found[0] || "SF Pro Text, -apple-system, BlinkMacSystemFont, sans-serif";
  const monoFont = found.find((f) => /mono/i.test(f)) || "SF Mono, JetBrains Mono, ui-monospace, monospace";
  return { headingFont, bodyFont, monoFont, scaleNotes: "iOS / Mobile scale (390pt base)" };
}

function extractSummary(raw, slug) {
  const cleaned = raw.replace(/^---[\s\S]*?---\s*/, "");
  for (const line of cleaned.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith("|") || t.startsWith("```") || t.startsWith(">")) continue;
    return t.replace(/\*\*/g, "").slice(0, 220);
  }
  return `Mobile-verified design language inspired by ${titleFromSlug(slug)} (komako-workshop/stringers, MIT).`;
}

function main() {
  if (!fs.existsSync(STRINGERS_DIR)) {
    throw new Error(`Stringers design-md directory not found: ${STRINGERS_DIR}`);
  }
  const idx = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
  const slices = JSON.parse(fs.readFileSync(SLICES_PATH, "utf8"));
  const strDirs = fs
    .readdirSync(STRINGERS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(STRINGERS_DIR, d.name, "DESIGN.md")))
    .map((d) => d.name)
    .sort();
  const strSlugSet = new Set(strDirs.map(normalizeSlug));

  // 1. Repair existing 134 VoltAgent entries (keep primary data intact, fix category drift + add platforms/sourceRepo)
  let recategorized = 0;
  const existingBySlug = new Map();
  for (const item of idx.items) {
    const textLower = `${item.summary || ""} ${(item.dos || []).join(" ")}`.toLowerCase();
    const fixedCat = inferCategoryFixed(item.slug, textLower);
    if (fixedCat !== item.category) recategorized += 1;
    item.category = fixedCat;
    item.vibeTags = Array.from(new Set([fixedCat, ...(item.vibeTags || []).filter((v) => !["ai", "devtools", "editorial", "saas-workspace", "fintech", "consumer", "automotive-hardware"].includes(v))]));
    item.sourceRepo = item.sourceRepo || "VoltAgent/awesome-design-md";
    const isCross = CROSS_PLATFORM_SLUGS.has(item.slug) || strSlugSet.has(item.slug);
    item.platforms = isCross ? ["web", "mobile"] : ["web"];
    existingBySlug.set(item.slug, item);
  }

  // 2. Append net-new stringers/design-md entries (platforms: ["mobile"])
  let added = 0;
  for (const dirName of strDirs) {
    const slug = normalizeSlug(dirName);
    if (!slug || existingBySlug.has(slug)) continue;
    const raw = fs.readFileSync(path.join(STRINGERS_DIR, dirName, "DESIGN.md"), "utf8");
    const sanitized = sanitizeMd(raw);
    const mdRel = `md/${slug}.md`;
    fs.writeFileSync(path.join(MD_DIR, `${slug}.md`), sanitized, "utf8");
    const sha256 = crypto.createHash("sha256").update(sanitized).digest("hex");
    const { mode, palette } = extractHexPalette(sanitized);
    const typography = extractTypography(sanitized);
    const summary = extractSummary(sanitized, slug);
    const category = inferCategoryFixed(slug, `${slug} ${summary}`.toLowerCase());
    const hasCjk = /[\u4e00-\u9fff]/.test(sanitized.slice(0, 600));
    const entry = {
      slug,
      title: titleFromSlug(slug),
      category,
      platforms: ["mobile"],
      sourceRepo: "komako-workshop/stringers",
      language: hasCjk ? "zh" : "en",
      vibeTags: [category, "mobile-ios", `${mode}-mode`],
      themeModes: [mode],
      summary,
      palette,
      typography,
      elevationAndRadius: {
        radiusSummary: "Mobile-first radii (8–16pt cards, capsule pills)",
        shadowSummary: "Subtle hairline or surface separation (iOS Simulator verified)",
      },
      roundedTokens: { xs: "6px", sm: "8px", md: "12px", lg: "16px", full: "999px" },
      spacingTokens: { xs: "4px", sm: "8px", md: "12px", lg: "16px", xl: "20px", xxl: "24px" },
      componentTokens: {},
      responsiveRules: ["Mobile-first 390pt viewport with safe-area insets and >=44pt touch targets."],
      iconographyNote: "Use a single consistent outline icon family (SF Symbols / Lucide / BrandIcon).",
      componentsSummary: [],
      dos: ["Inherit project DESIGN.md tokens consistently and maintain >=4.5:1 body contrast."],
      donts: ["Avoid nested card boxes, decorative gradients without purpose, and sub-44pt mobile targets."],
      layoutRules: ["Base grid: 4pt / 8pt mobile spacing rhythm."],
      markdownRelPath: mdRel,
      sha256,
    };
    idx.items.push(entry);
    existingBySlug.set(slug, entry);
    added += 1;
  }

  // Sort deterministically by slug
  idx.items.sort((a, b) => a.slug.localeCompare(b.slug));
  const catMap = new Map();
  const platMap = { web: 0, mobile: 0, cross: 0 };
  for (const item of idx.items) {
    catMap.set(item.category, (catMap.get(item.category) || 0) + 1);
    const p = item.platforms || ["web"];
    if (p.includes("web") && p.includes("mobile")) platMap.cross += 1;
    else if (p.includes("mobile")) platMap.mobile += 1;
    else platMap.web += 1;
  }
  idx.count = idx.items.length;
  idx.categories = Array.from(catMap.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, count]) => ({ id, count }));
  idx.sourceRepos = [
    { repo: "VoltAgent/awesome-design-md", license: "MIT", commitSha: idx.sourceCommitSha },
    { repo: "komako-workshop/stringers", license: "MIT", commitSha: STRINGERS_SHA },
  ];
  idx.platformCounts = platMap;
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 2) + "\n", "utf8");

  // 3. Rebuild typography & palettes slices to stay strictly 1:1 with index.json count
  slices.typography = idx.items.map((item) => ({
    slug: item.slug,
    title: item.title,
    category: item.category,
    headingFont: item.typography.headingFont,
    bodyFont: item.typography.bodyFont,
    monoFont: item.typography.monoFont || "ui-monospace, monospace",
  }));
  slices.palettes = idx.items.map((item) => ({
    slug: item.slug,
    title: item.title,
    category: item.category,
    themeModes: item.themeModes,
    backgroundHex: item.palette.backgroundHex,
    surfaceHex: item.palette.surfaceHex,
    primaryHex: item.palette.primaryHex,
    textHex: item.palette.textHex,
  }));
  fs.writeFileSync(SLICES_PATH, JSON.stringify(slices, null, 2) + "\n", "utf8");

  // 4. Append MIT attribution to THIRD_PARTY_NOTICES.md (idempotent)
  const notices = fs.existsSync(THIRD_PARTY_PATH) ? fs.readFileSync(THIRD_PARTY_PATH, "utf8") : "";
  if (!notices.includes("komako-workshop/stringers")) {
    const block = `\n## komako-workshop/stringers (MIT)\n\n- **Source Repository:** https://github.com/komako-workshop/stringers\n- **Pinned Commit SHA:** \`${STRINGERS_SHA}\`\n- **License:** MIT\n- **Scope:** Mobile-first \`DESIGN.md\` token references (deduped into \`catalogs/design-systems/\` with \`platforms: ["mobile"]\`) and mobile craft-floor guidance in \`optional-packs/mobile-ios-craft/\`.\n`;
    fs.writeFileSync(THIRD_PARTY_PATH, notices.trimEnd() + "\n" + block, "utf8");
  }

  console.log(JSON.stringify({
    total: idx.count,
    added_from_stringers: added,
    recategorized_existing: recategorized,
    categories: idx.categories,
    platformCounts: platMap,
  }, null, 2));
}

main();
