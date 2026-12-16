// @story 17.11
// @implements AC-04, AC-05, AC-07 (Category-Aware Sandboxed Showcase HTML, Semantic Status Rendering & UI Kit Specimens)
import type { DesignSystemEntryDto } from "../../../lib/validations/design-systems";
import {
  formatDesignSystemModeLabel,
  parseHexLuminance,
  pickContrastInk,
  resolveShowcasePalette,
  wcagContrastRatio,
  type ResolvedShowcasePalette,
} from "./designSystemShowcasePalette";

export {
  formatDesignSystemModeLabel,
  parseHexLuminance,
  pickContrastInk,
  resolveShowcasePalette,
  wcagContrastRatio,
  type ResolvedShowcasePalette,
};

export interface ShowcaseHtmlLabels {
  demoPrimaryBtn: string;
  demoSecondaryBtn: string;
  demoSearchPlaceholder: string;
  demoActiveStatus: string;
}

export interface ShowcaseUiSpecimen {
  id: string;
  name: string;
  category: string;
  colSpan: 1 | 2;
  rationale: string;
  htmlSnippet: string;
  previewHtml: string;
}

type TFunc = (key: string, fallback: string, opts?: Record<string, unknown>) => string;

const BENTO_SINGLE_SPAN = 1;
const BENTO_WIDE_SPAN = 2;
const SWATCH_STRIP_LIMIT = 5;

const CAT_LABEL_KEYS: Readonly<Record<string, [string, string]>> = {
  ai: ["designSystems.catAi", "AI"],
  devtools: ["designSystems.catDevtools", "DevTools"],
  editorial: ["designSystems.catEditorial", "Editorial"],
  "saas-workspace": ["designSystems.catSaas", "SaaS"],
  fintech: ["designSystems.catFintech", "Fintech"],
  "automotive-hardware": ["designSystems.catHardware", "Phần cứng"],
  consumer: ["designSystems.catConsumer", "Consumer"],
};

export function escapeShowcaseHtml(raw: string): string {
  return String(raw || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function localizeDesignSystemCategory(category: string, t: TFunc): string {
  const meta = CAT_LABEL_KEYS[category];
  return meta ? t(meta[0], meta[1]) : category;
}

export function buildLocalizedDesignSystemSummary(entry: DesignSystemEntryDto, t: TFunc): string {
  const category = localizeDesignSystemCategory(entry.category, t);
  const modesList = entry.themeModes.length > 0 ? entry.themeModes : ["light"];
  const modes = modesList.map((m) => formatDesignSystemModeLabel(m, t)).join(", ");
  const headingFont = entry.typography.headingFont.split(",")[0].trim() || "Sans";
  const bodyFont = entry.typography.bodyFont.split(",")[0].trim() || headingFont;
  return t(
    "designSystems.localizedSummary",
    "Hệ thiết kế {{category}} hỗ trợ chế độ {{modes}}, dùng cặp chữ {{headingFont}} và {{bodyFont}} với phân tầng màu rõ ràng.",
    { category, modes, headingFont, bodyFont },
  );
}

function cleanComponentLabel(raw: string | undefined): string {
  if (!raw) return "Surface Component";
  const cleaned = raw.replace(/\{[a-z0-9._-]+\}/gi, "").replace(/\s{2,}/g, " ").trim();
  return cleaned || "Surface Component";
}

function buildSwatchDotsHtml(entry: DesignSystemEntryDto, c: ResolvedShowcasePalette): string {
  return entry.palette.swatches
    .slice(0, SWATCH_STRIP_LIMIT)
    .map((sw) => `<span title="${escapeShowcaseHtml(sw.role)}" style="width:10px;height:10px;border-radius:999px;background:${escapeShowcaseHtml(sw.hex)};border:1px solid ${c.borderOnSurface};display:inline-block;"></span>`)
    .join("");
}

function renderStatusValueHtml(text: string, c: ResolvedShowcasePalette, extraStyle = ""): string {
  if (c.statusPositiveReadableOnSurface) {
    return `<span style="color:${c.statusPositive};font-weight:600;${extraStyle}">${text}</span>`;
  }
  return `<span style="display:inline-flex;align-items:center;gap:5px;color:${c.textOnSurface};font-weight:600;${extraStyle}"><span style="width:7px;height:7px;border-radius:999px;background:${c.statusPositive};display:inline-block;flex-shrink:0;"></span>${text}</span>`;
}

interface DemoRenderCtx {
  entry: DesignSystemEntryDto;
  labels: ShowcaseHtmlLabels;
  c: ResolvedShowcasePalette;
  safeTitle: string;
  safeFont: string;
  safeMono: string;
  safePattern: string;
}

function buildEditorialDemoBody(ctx: DemoRenderCtx): string {
  const { entry, labels, c, safeTitle, safeFont, safePattern } = ctx;
  const dots = buildSwatchDotsHtml(entry, c);
  return `<header style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid ${c.borderOnBg};padding-bottom:12px;margin-bottom:20px;"><strong style="font-size:15px;">${safeTitle} Editorial</strong><span style="padding:5px 13px;border-radius:${c.ctaRadius};border:${c.ctaBorder};background:${c.primary};color:${c.onPrimary};font-size:11px;font-weight:600;">${escapeShowcaseHtml(labels.demoPrimaryBtn)}</span></header>
    <article style="max-width:680px;display:flex;flex-direction:column;gap:14px;"><span style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${c.accentTextOnBg};font-weight:700;">ISSUE FEATURE · ${safeTitle}</span><h1 style="margin:0;font-family:${safeFont};font-size:30px;line-height:1.18;">Structured Typography & Surface Calm</h1><p style="margin:0;color:${c.mutedOnBg};font-size:13.5px;line-height:1.65;">${safeTitle} typographic hierarchy, hairline rules, and palette harmony.</p>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:6px;"><div style="padding:14px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};"><strong>Lead Essay</strong><div style="font-size:12px;color:${c.mutedOnSurface};margin-top:4px;">${safePattern}</div></div><div style="padding:14px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};"><strong>Font Spec</strong><div style="font-size:12px;color:${c.mutedOnSurface};margin-top:4px;">${safeFont}</div></div></div><div style="display:flex;gap:6px;align-items:center;">${dots}</div></article>`;
}

function buildFintechDemoBody(ctx: DemoRenderCtx): string {
  const { entry, labels, c, safeTitle, safeMono, safePattern } = ctx;
  const statusVal = escapeShowcaseHtml(labels.demoActiveStatus);
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};margin-bottom:14px;"><div style="display:flex;align-items:center;gap:8px;"><span style="width:9px;height:9px;border-radius:999px;background:${c.primary};border:${c.ctaBorder};display:inline-block;"></span><strong style="font-size:14px;">${safeTitle} Exchange</strong></div><button type="button" style="border:${c.ctaBorder};border-radius:${c.ctaRadius};background:${c.primary};color:${c.onPrimary};padding:6px 13px;font-size:11.5px;font-weight:700;white-space:nowrap;">${escapeShowcaseHtml(labels.demoPrimaryBtn)}</button></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:8px;margin-bottom:14px;"><div style="padding:10px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};"><div style="font-size:10.5px;color:${c.mutedOnSurface};">Volume 24h</div><div style="font-family:${safeMono};font-size:16px;font-weight:700;margin-top:4px;">$148.9K</div></div><div style="padding:10px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};"><div style="font-size:10.5px;color:${c.mutedOnSurface};">Uptime</div><div style="font-family:${safeMono};font-size:16px;font-weight:700;margin-top:4px;">${renderStatusValueHtml("99.94%", c)}</div></div><div style="padding:10px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};"><div style="font-size:10.5px;color:${c.mutedOnSurface};">Latency</div><div style="font-family:${safeMono};font-size:16px;font-weight:700;margin-top:4px;">12 ms</div></div></div>
    <section style="background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};overflow:hidden;"><div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid ${c.borderOnSurface};font-weight:600;font-size:12px;"><span>${safePattern}</span><span style="display:inline-flex;gap:4px;">${buildSwatchDotsHtml(entry, c)}</span></div><div style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:10px;padding:10px 14px;border-bottom:1px solid ${c.borderOnSurface};font-size:12px;"><span>Token Sync</span>${renderStatusValueHtml(statusVal, c)}${renderStatusValueHtml("+$4,200", c, `text-align:right;font-family:${safeMono};`)}</div><div style="display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:10px;padding:10px 14px;font-size:12px;"><span>Spec Audit</span><span style="color:${c.mutedOnSurface};">WCAG AA</span><span style="text-align:right;font-family:${safeMono};">100/100</span></div></section>`;
}

function buildConsumerDemoBody(ctx: DemoRenderCtx): string {
  const { entry, labels, c, safeTitle, safeFont, safePattern } = ctx;
  return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};margin-bottom:14px;"><div style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:999px;background:${c.primary};border:${c.ctaBorder};display:inline-block;"></span><strong style="font-size:14px;">${safeTitle}</strong></div><button type="button" style="border:${c.ctaBorder};border-radius:${c.ctaRadius};background:${c.primary};color:${c.onPrimary};padding:6px 14px;font-size:11.5px;font-weight:700;">${escapeShowcaseHtml(labels.demoPrimaryBtn)}</button></div>
    <section style="padding:18px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};margin-bottom:14px;display:flex;flex-direction:column;gap:10px;"><div style="display:flex;justify-content:space-between;align-items:center;"><span style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${c.accentTextOnSurface};">${safeTitle} · ${escapeShowcaseHtml(labels.demoActiveStatus)}</span><span style="display:inline-flex;gap:4px;">${buildSwatchDotsHtml(entry, c)}</span></div><h1 style="margin:0;font-family:${safeFont};font-size:24px;letter-spacing:-0.02em;">${safeTitle} Brand Surface</h1><p style="margin:0;color:${c.mutedOnSurface};font-size:12.5px;line-height:1.5;">${safePattern} styled cleanly with ${c.primary} CTA contrast and ${c.ctaRadius} control geometry.</p><div style="display:flex;gap:8px;flex-wrap:wrap;"><span style="padding:7px 14px;border-radius:${c.ctaRadius};border:${c.ctaBorder};background:${c.primary};color:${c.onPrimary};font-size:11.5px;font-weight:700;">${escapeShowcaseHtml(labels.demoPrimaryBtn)}</span><span style="padding:7px 14px;border-radius:${c.ctaRadius};border:1px solid ${c.borderOnSurface};background:${c.bg};color:${c.textOnBg};font-size:11.5px;">${escapeShowcaseHtml(labels.demoSecondaryBtn)}</span></div></section>`;
}

function buildWorkspaceDemoBody(ctx: DemoRenderCtx): string {
  const { entry, labels, c, safeTitle, safeFont, safeMono, safePattern } = ctx;
  return `<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};margin-bottom:14px;"><div style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:999px;background:${c.primary};border:${c.ctaBorder};display:inline-block;"></span><strong style="font-size:13.5px;">${safeTitle}</strong><span style="display:inline-flex;gap:4px;margin-left:4px;">${buildSwatchDotsHtml(entry, c)}</span></div><div style="display:flex;gap:8px;"><button type="button" style="border:1px solid ${c.borderOnSurface};background:transparent;color:${c.textOnSurface};border-radius:${c.ctaRadius};padding:6px 11px;font-size:11.5px;">${escapeShowcaseHtml(labels.demoSecondaryBtn)}</button><button type="button" style="border:${c.ctaBorder};background:${c.primary};color:${c.onPrimary};border-radius:${c.ctaRadius};padding:6px 12px;font-size:11.5px;font-weight:700;">${escapeShowcaseHtml(labels.demoPrimaryBtn)}</button></div></div>
    <section style="padding:18px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};box-shadow:${c.cardShadow};margin-bottom:14px;display:flex;flex-direction:column;gap:10px;"><h1 style="margin:0;font-family:${safeFont};font-size:24px;letter-spacing:-0.02em;">${safeTitle} Live Workspace Preview</h1><p style="margin:0;color:${c.mutedOnSurface};font-size:13px;line-height:1.5;">Canvas ${c.bg}, surface ${c.surface}, CTA ${c.primary}.</p><div style="display:flex;gap:8px;align-items:center;"><input readonly value="${escapeShowcaseHtml(labels.demoSearchPlaceholder)}" style="flex:1;height:34px;padding:0 12px;border-radius:${c.radius};border:1px solid ${c.borderOnBg};background:${c.bg};color:${c.textOnBg};font-size:12px;"/><span style="padding:7px 13px;border-radius:${c.ctaRadius};border:${c.ctaBorder};background:${c.primary};color:${c.onPrimary};font-size:12px;font-weight:700;">${escapeShowcaseHtml(labels.demoActiveStatus)}</span></div></section>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;"><div style="padding:12px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};"><div style="font-size:11px;color:${c.mutedOnSurface};">Primary Pattern</div><div style="font-size:13px;font-weight:600;margin-top:4px;">${safePattern}</div></div><div style="padding:12px;background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.radius};"><div style="font-size:11px;color:${c.mutedOnSurface};">Heading · Mono</div><div style="font-family:${safeMono};font-size:12px;margin-top:4px;color:${c.accentTextOnSurface};">${safeFont}</div></div></div>`;
}

const CATEGORY_BODY_BUILDERS: Readonly<Record<string, (ctx: DemoRenderCtx) => string>> = {
  editorial: buildEditorialDemoBody,
  fintech: buildFintechDemoBody,
  consumer: buildConsumerDemoBody,
  "automotive-hardware": buildConsumerDemoBody,
};

function buildCategoryShowcaseBody(entry: DesignSystemEntryDto, labels: ShowcaseHtmlLabels, c: ResolvedShowcasePalette): string {
  const ctx: DemoRenderCtx = {
    entry,
    labels,
    c,
    safeTitle: escapeShowcaseHtml(entry.title),
    safeFont: escapeShowcaseHtml(entry.typography.headingFont),
    safeMono: escapeShowcaseHtml(entry.typography.monoFont || "monospace"),
    safePattern: escapeShowcaseHtml(cleanComponentLabel(entry.componentsSummary[0])),
  };
  return (CATEGORY_BODY_BUILDERS[entry.category] ?? buildWorkspaceDemoBody)(ctx);
}

export function buildDesignSystemCategoryDemoHtml(
  entry: DesignSystemEntryDto,
  labels: ShowcaseHtmlLabels,
  activeMode?: string,
): string {
  const c = resolveShowcasePalette(entry, activeMode);
  const bodyFont = escapeShowcaseHtml(entry.typography.bodyFont);
  return `<!DOCTYPE html><html><head><style>*{box-sizing:border-box;}body{margin:0;padding:18px;background:${c.bg};color:${c.textOnBg};font-family:${bodyFont};}</style></head><body><main style="max-width:980px;margin:0 auto;">${buildCategoryShowcaseBody(entry, labels, c)}</main></body></html>`;
}

export function buildShowcaseUiKitSpecimens(
  entry: DesignSystemEntryDto,
  labels: ShowcaseHtmlLabels,
  activeMode?: string,
): ShowcaseUiSpecimen[] {
  const c = resolveShowcasePalette(entry, activeMode);
  const heading = escapeShowcaseHtml(entry.typography.headingFont);
  const mono = escapeShowcaseHtml(entry.typography.monoFont || "monospace");
  const title = escapeShowcaseHtml(entry.title);
  const bodyFont = escapeShowcaseHtml(entry.typography.bodyFont);
  const pBtn = escapeShowcaseHtml(labels.demoPrimaryBtn);
  const sBtn = escapeShowcaseHtml(labels.demoSecondaryBtn);
  const searchPh = escapeShowcaseHtml(labels.demoSearchPlaceholder);
  const statusTxt = renderStatusValueHtml(escapeShowcaseHtml(labels.demoActiveStatus), c);
  const bgCard = `background:${c.bg};color:${c.textOnBg};padding:10px 12px;border-radius:${c.radius};border:1px solid ${c.borderOnBg};font-family:${bodyFont};width:100%;height:100%;`;
  const surfCard = `background:${c.surface};color:${c.textOnSurface};padding:10px 12px;border-radius:${c.radius};border:1px solid ${c.borderOnSurface};box-shadow:${c.cardShadow};font-family:${bodyFont};width:100%;height:100%;`;
  return [
    {
      id: `${entry.slug}-buttons`, name: "Action Bar & Pills", category: "Controls", colSpan: BENTO_SINGLE_SPAN,
      rationale: `${entry.title} primary CTA contrast + outline pill discipline`,
      htmlSnippet: `<div style="${bgCard}display:flex;gap:8px;align-items:center;"><button style="background:${c.primary};color:${c.onPrimary};border:${c.ctaBorder};border-radius:${c.ctaRadius};padding:7px 14px;font-weight:700;">${pBtn}</button><button style="background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.ctaRadius};padding:7px 12px;">${sBtn}</button></div>`,
      previewHtml: `<div style="${bgCard}display:flex;gap:6px;align-items:center;flex-wrap:wrap;"><span style="background:${c.primary};color:${c.onPrimary};border:${c.ctaBorder};border-radius:${c.ctaRadius};padding:5px 11px;font-size:11px;font-weight:700;white-space:nowrap;">${pBtn}</span><span style="background:${c.surface};color:${c.textOnSurface};border:1px solid ${c.borderOnSurface};border-radius:${c.ctaRadius};padding:5px 10px;font-size:11px;white-space:nowrap;">${sBtn}</span></div>`,
    },
    {
      id: `${entry.slug}-kpi-card`, name: "Metric Surface", category: "Data Display", colSpan: BENTO_SINGLE_SPAN,
      rationale: `${entry.title} elevated card ladder with tabular monospace figure`,
      htmlSnippet: `<div style="${surfCard}"><div style="font-size:11px;color:${c.mutedOnSurface};">${title} Metric</div><div style="font-family:${heading};font-size:20px;font-weight:700;">98.4%</div></div>`,
      previewHtml: `<div style="${surfCard}display:flex;justify-content:space-between;align-items:center;gap:6px;"><div style="min-width:0;"><div style="font-size:10px;color:${c.mutedOnSurface};">${title}</div><div style="font-family:${heading};font-size:17px;font-weight:700;color:${c.textOnSurface};">98.4%</div></div><span style="font-family:${mono};font-size:10px;font-weight:700;padding:2px 8px;border:${c.ctaBorder};border-radius:${c.ctaRadius};background:${c.primary};color:${c.onPrimary};white-space:nowrap;">+12%</span></div>`,
    },
    {
      id: `${entry.slug}-search-input`, name: "Search & Filter Field", category: "Forms", colSpan: BENTO_WIDE_SPAN,
      rationale: `${entry.title} border contrast & compact field geometry`,
      htmlSnippet: `<div style="${bgCard}display:flex;gap:6px;"><input placeholder="${searchPh}" style="flex:1;padding:6px 10px;border-radius:${c.radius};border:1px solid ${c.borderOnSurface};background:${c.surface};color:${c.textOnSurface};"/></div>`,
      previewHtml: `<div style="${bgCard}display:flex;gap:6px;align-items:center;"><span style="flex:1;padding:5px 9px;border-radius:${c.radius};border:1px solid ${c.borderOnSurface};background:${c.surface};color:${c.mutedOnSurface};font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${searchPh}</span><span style="padding:5px 9px;border-radius:${c.radius};background:${c.surface};border:1px solid ${c.borderOnSurface};font-size:10px;color:${c.textOnSurface};">⌘K</span></div>`,
    },
    {
      id: `${entry.slug}-hairline-row`, name: "Hairline List Row", category: "Navigation", colSpan: BENTO_WIDE_SPAN,
      rationale: `${entry.title} hairline separation over heavy shadows`,
      htmlSnippet: `<div style="${surfCard}display:flex;justify-content:space-between;"><span>${title} Item</span>${statusTxt}</div>`,
      previewHtml: `<div style="${surfCard}padding:0;overflow:hidden;display:flex;flex-direction:column;justify-content:center;"><div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border-bottom:1px solid ${c.borderOnSurface};font-size:11px;color:${c.textOnSurface};"><span>Spec Token Sync</span>${statusTxt}</div><div style="display:flex;justify-content:space-between;padding:6px 10px;font-size:11px;color:${c.mutedOnSurface};"><span>Radius · ${escapeShowcaseHtml(c.radius)}</span><span>WCAG AA</span></div></div>`,
    },
  ];
}
