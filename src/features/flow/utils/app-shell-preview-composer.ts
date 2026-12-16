// @story 04.1, 04.4, 05.1
// @implements App-Shell-First Interactive Sketch & Contextual Modal Overlay Composer
import type { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-types";
import { normalizeViewportPreset, type ViewportPreset } from "../../../lib/validations/screen-fixture";
import { escapeHtmlAttr } from "./html-sandbox-sanitizer";

const STANDALONE_AUTH_PREFIXES = ["/login", "/signup", "/register", "/auth", "/onboarding", "/signin", "/forgot-password"];
const MAX_MOBILE_TAB_ITEMS = 5;
const MAX_SHELL_NAV_ITEMS = 8;
const MAX_OUTGOING_PILLS = 3;
const MOBILE_LAYOUT_WIDTH_THRESHOLD = 480;

export type AppShellLayoutVariant = "sidebar-topbar" | "topbar" | "mobile-tabs" | "chromeless";

export interface AppShellComposerLabels {
  lang?: string;
  portalLabel: string;
  nextCtaPrefix: string;
  closeModalLabel: string;
  modalContextPrefix: string;
}

export interface ComposeAppShellPreviewOpts {
  enabled: boolean;
  selectedNode: WorkbenchNode | null;
  nodes: ReadonlyArray<WorkbenchNode>;
  transitions: ReadonlyArray<WorkbenchTransition>;
  viewportPreset?: ViewportPreset | "desktop" | "tablet" | "mobile";
  portalKey?: string;
  projectTitle?: string;
  rawHtml: string;
  parentScreenHtml?: string;
  labels: AppShellComposerLabels;
}

function escapeHtmlText(raw: string): string {
  return escapeHtmlAttr(raw);
}

function isPrimaryNavScreen(node: WorkbenchNode): boolean {
  if (node.nodeType !== "screen") return false;
  return !node.screenKey.startsWith("edge-") && !node.screenKey.startsWith("fmea-");
}

function resolveShellVariant(
  selectedNode: WorkbenchNode,
  viewportPreset: ViewportPreset | "desktop" | "tablet" | "mobile" | undefined
): AppShellLayoutVariant {
  const explicit = selectedNode.sharedAppShellId?.trim().toLowerCase();
  if (explicit === "chromeless" || explicit === "none") return "chromeless";
  if (explicit === "topbar" || explicit === "mobile-tabs" || explicit === "sidebar-topbar") return explicit;
  const normalizedVp = normalizeViewportPreset(viewportPreset);
  if (normalizedVp === "mobile-390" || normalizedVp === "fold-outer-344") return "mobile-tabs";
  const route = (selectedNode.routePath || "").trim().toLowerCase();
  if (STANDALONE_AUTH_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`))) return "chromeless";
  return "sidebar-topbar";
}

function extractHtmlDocumentParts(rawHtml: string): { stylesHtml: string; bodyInnerHtml: string; bodySubstateAttr: string } {
  const styles: string[] = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null = styleRe.exec(rawHtml);
  while (m) {
    styles.push(`<style>${m[1]}</style>`);
    m = styleRe.exec(rawHtml);
  }
  const bodyMatch = /<body([^>]*)>([\s\S]*?)<\/body>/i.exec(rawHtml);
  const bodyAttrs = bodyMatch?.[1] ?? "";
  const subMatch = /data-ff-substate=["']([^"']+)["']/i.exec(bodyAttrs);
  const bodySubstateAttr = subMatch?.[1] ?? "DEFAULT";
  const stripped = (bodyMatch ? bodyMatch[2] : rawHtml)
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<\/?(?:html|head|body)[^>]*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  return { stylesHtml: styles.join("\n"), bodyInnerHtml: stripped.trim(), bodySubstateAttr };
}

function resolveParentScreenNode(
  selectedNode: WorkbenchNode,
  nodes: ReadonlyArray<WorkbenchNode>,
  transitions: ReadonlyArray<WorkbenchTransition>,
  primaryScreens: ReadonlyArray<WorkbenchNode>
): WorkbenchNode | null {
  const incoming = transitions.find((tr) => tr.targetNodeId === selectedNode.id && tr.sourceNodeId !== selectedNode.id);
  if (incoming) {
    const sourceMatch = nodes.find((n) => n.id === incoming.sourceNodeId);
    if (sourceMatch && sourceMatch.nodeType === "screen") return sourceMatch;
  }
  return primaryScreens[0] ?? null;
}

function buildAppShellStyles(variant: AppShellLayoutVariant): string {
  return `<style>
.cw-shell-root{display:flex;flex-direction:column;min-height:100vh;width:100%;background:var(--bg-canvas,#f7f5f0);color:var(--text-primary,#12161f);font-family:var(--font-sans,Inter,system-ui,sans-serif);box-sizing:border-box}
.cw-shell-root *{box-sizing:border-box}
.cw-shell-frame{display:flex;flex:1;min-height:0;width:100%}
.cw-shell-sidebar{width:196px;min-width:196px;border-right:1px solid var(--border-default,#d4d0c8);background:var(--bg-surface,#ffffff);padding:12px 10px;display:flex;flex-direction:column;gap:6px}
.cw-shell-brand{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px 10px;border-bottom:1px solid var(--border-subtle,#e6e3dc);font-size:12px;font-weight:700;color:var(--text-primary,#12161f)}
.cw-shell-portal-pill{font-size:10px;font-weight:600;padding:1px 6px;border-radius:var(--radius-pill,9999px);background:var(--bg-subtle,#efeae2);color:var(--text-secondary,#4b5565)}
.cw-shell-nav-list{display:flex;flex-direction:column;gap:3px;padding-top:4px}
.cw-shell-nav-btn{display:flex;align-items:center;gap:6px;width:100%;text-align:left;padding:6px 8px;border:none;border-radius:var(--radius-sm,8px);background:transparent;color:var(--text-secondary,#4b5565);font-size:11.5px;font-weight:500;cursor:pointer;font-family:inherit}
.cw-shell-nav-btn:hover{background:var(--bg-subtle,#efeae2);color:var(--text-primary,#12161f)}
.cw-shell-nav-btn.is-active{background:var(--bg-selected,#e8f0fe);color:var(--action-primary,#2563eb);font-weight:600}
.cw-shell-content-col{flex:1;min-width:0;display:flex;flex-direction:column;position:relative;overflow:hidden}
.cw-shell-topbar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;padding:6px 12px;border-bottom:1px solid var(--border-default,#d4d0c8);background:var(--bg-surface,#ffffff);flex-wrap:wrap}
.cw-shell-crumbs{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-secondary,#4b5565);min-width:0}
.cw-shell-crumbs strong{color:var(--text-primary,#12161f);font-weight:600}
.cw-shell-cta-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cw-shell-cta-pill{padding:3px 9px;border-radius:var(--radius-xs,6px);border:1px solid var(--border-default,#d4d0c8);background:var(--bg-subtle,#f3f1ec);color:var(--text-primary,#12161f);font-size:10.5px;font-weight:600;cursor:pointer;font-family:inherit}
.cw-shell-cta-pill:hover{border-color:var(--action-primary,#2563eb);color:var(--action-primary,#2563eb)}
.cw-shell-main{flex:1;min-height:0;overflow:auto;padding:12px}
.cw-shell-topbar-nav{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.cw-shell-topbar-nav .cw-shell-nav-btn{width:auto;padding:4px 8px}
.cw-shell-bottom-tabs{display:flex;align-items:center;justify-content:space-around;border-top:1px solid var(--border-default,#d4d0c8);background:var(--bg-surface,#ffffff);padding:6px 4px;gap:4px}
.cw-shell-bottom-tabs .cw-shell-nav-btn{justify-content:center;text-align:center;flex:1;padding:6px 4px;font-size:10.5px}
.cw-modal-backdrop{position:absolute;inset:0;background:rgba(15,23,42,0.42);display:flex;align-items:center;justify-content:center;padding:20px;z-index:20}
.cw-modal-dialog{width:min(460px,100%);max-height:85vh;overflow:auto;border-radius:var(--radius-md,12px);border:1px solid var(--border-default,#d4d0c8);background:var(--bg-surface,#ffffff);box-shadow:0 16px 40px rgba(15,23,42,0.22);display:flex;flex-direction:column}
.cw-modal-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid var(--border-subtle,#e6e3dc);background:var(--bg-subtle,#f3f1ec)}
.cw-modal-title{font-size:12px;font-weight:600;color:var(--text-primary,#12161f)}
.cw-modal-close{border:1px solid var(--border-default,#d4d0c8);background:var(--bg-surface,#ffffff);color:var(--text-primary,#12161f);border-radius:var(--radius-xs,6px);padding:2px 8px;font-size:11px;font-weight:600;cursor:pointer}
.cw-modal-body{padding:12px}
.cw-modal-parent-fallback{border:1px dashed var(--border-default,#d4d0c8);border-radius:var(--radius-md,10px);background:var(--bg-surface,#ffffff);padding:20px;color:var(--text-secondary,#4b5565)}
@media (max-width:${MOBILE_LAYOUT_WIDTH_THRESHOLD}px){.cw-shell-sidebar{display:none}}
${variant === "mobile-tabs" ? ".cw-shell-sidebar{display:none}" : ""}
</style>`;
}

const SHELL_BODY_RESET_STYLE = "<style>body.cw-shell-body{margin:0;padding:0;display:block;min-height:100vh}</style>";

function renderNavButtonsHtml(screens: ReadonlyArray<WorkbenchNode>, activeScreenId: string | null): string {
  return screens
    .map((scr) => {
      const activeCls = scr.id === activeScreenId ? " is-active" : "";
      const currentAttr = scr.id === activeScreenId ? ' aria-current="page"' : "";
      return `<button type="button" class="cw-shell-nav-btn${activeCls}" data-testid="app-shell-nav-${escapeHtmlAttr(scr.screenKey)}" data-cowok-nav="${escapeHtmlAttr(scr.screenKey)}"${currentAttr}>${escapeHtmlText(scr.title)}</button>`;
    })
    .join("");
}

function renderOutgoingPillsHtml(
  selectedNode: WorkbenchNode,
  nodes: ReadonlyArray<WorkbenchNode>,
  transitions: ReadonlyArray<WorkbenchTransition>,
  nextPrefix: string
): string {
  const outgoing = transitions
    .filter((tr) => tr.sourceNodeId === selectedNode.id)
    .map((tr) => nodes.find((n) => n.id === tr.targetNodeId))
    .filter((n): n is WorkbenchNode => Boolean(n))
    .slice(0, MAX_OUTGOING_PILLS);
  if (outgoing.length === 0) return "";
  const pills = outgoing
    .map((target) => `<button type="button" class="cw-shell-cta-pill" data-testid="app-shell-next-${escapeHtmlAttr(target.screenKey)}" data-cowok-nav="${escapeHtmlAttr(target.screenKey)}">${escapeHtmlText(nextPrefix)}: ${escapeHtmlText(target.title)}</button>`)
    .join("");
  return `<div class="cw-shell-cta-row">${pills}</div>`;
}

function renderContextualMainAndModal(opts: {
  selectedNode: WorkbenchNode;
  parentNode: WorkbenchNode | null;
  pageParts: { stylesHtml: string; bodyInnerHtml: string };
  parentScreenHtml?: string;
  labels: AppShellComposerLabels;
}): { extraStyles: string; mainHtml: string; overlayHtml: string } {
  const { selectedNode, parentNode, pageParts, parentScreenHtml, labels } = opts;
  if (selectedNode.nodeType !== "modal") {
    return { extraStyles: "", mainHtml: pageParts.bodyInnerHtml, overlayHtml: "" };
  }
  const parentParts = parentScreenHtml ? extractHtmlDocumentParts(parentScreenHtml) : null;
  const parentBody = parentParts?.bodyInnerHtml
    ? parentParts.bodyInnerHtml
    : `<div class="cw-modal-parent-fallback"><strong>${escapeHtmlText(parentNode?.title ?? labels.portalLabel)}</strong><p>${escapeHtmlText(parentNode?.routePath ?? "/")}</p></div>`;
  const closeNavAttr = parentNode ? ` data-cowok-nav="${escapeHtmlAttr(parentNode.screenKey)}"` : "";
  const modalHeaderTitle = parentNode ? `${labels.modalContextPrefix}: ${parentNode.title} -> ${selectedNode.title}` : selectedNode.title;
  const overlayHtml = `<div class="cw-modal-backdrop" data-testid="app-shell-modal-backdrop" role="presentation"><div class="cw-modal-dialog" data-testid="app-shell-modal-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtmlAttr(selectedNode.title)}"><div class="cw-modal-head"><span class="cw-modal-title">${escapeHtmlText(modalHeaderTitle)}</span><button type="button" class="cw-modal-close" data-testid="app-shell-modal-close"${closeNavAttr}>${escapeHtmlText(labels.closeModalLabel)}</button></div><div class="cw-modal-body">${pageParts.bodyInnerHtml}</div></div></div>`;
  return { extraStyles: parentParts?.stylesHtml ?? "", mainHtml: parentBody, overlayHtml };
}

function buildShellBodyMarkup(opts: {
  variant: AppShellLayoutVariant;
  brandTitle: string;
  portalLabel: string;
  selectedNode: WorkbenchNode;
  activeNavScreenId: string | null;
  primaryScreens: ReadonlyArray<WorkbenchNode>;
  nodes: ReadonlyArray<WorkbenchNode>;
  transitions: ReadonlyArray<WorkbenchTransition>;
  mainHtml: string;
  overlayHtml: string;
  labels: AppShellComposerLabels;
}): string {
  const { variant, brandTitle, portalLabel, selectedNode, activeNavScreenId, primaryScreens, nodes, transitions, mainHtml, overlayHtml, labels } = opts;
  const maxNav = variant === "mobile-tabs" ? MAX_MOBILE_TAB_ITEMS : MAX_SHELL_NAV_ITEMS;
  const navButtons = renderNavButtonsHtml(primaryScreens.slice(0, maxNav), activeNavScreenId);
  const outgoingHtml = renderOutgoingPillsHtml(selectedNode, nodes, transitions, labels.nextCtaPrefix);
  const sidebarHtml = variant === "sidebar-topbar"
    ? `<aside class="cw-shell-sidebar" data-testid="app-shell-sidebar" aria-label="${escapeHtmlAttr(brandTitle)}"><div class="cw-shell-brand"><span>${escapeHtmlText(brandTitle)}</span><span class="cw-shell-portal-pill">${escapeHtmlText(portalLabel)}</span></div><nav class="cw-shell-nav-list">${navButtons}</nav></aside>`
    : "";
  const topbarNavHtml = variant === "topbar" ? `<nav class="cw-shell-topbar-nav" data-testid="app-shell-topbar-nav">${navButtons}</nav>` : "";
  const bottomTabsHtml = variant === "mobile-tabs" ? `<nav class="cw-shell-bottom-tabs" data-testid="app-shell-bottom-tabs">${navButtons}</nav>` : "";
  const topbarHtml = `<header class="cw-shell-topbar" data-testid="app-shell-topbar"><div class="cw-shell-crumbs"><span>${escapeHtmlText(portalLabel)}</span><span>/</span><strong>${escapeHtmlText(selectedNode.title)}</strong></div>${topbarNavHtml}${outgoingHtml}</header>`;
  return `<div class="cw-shell-root" data-cowok-app-shell="true" data-shell-variant="${variant}"><div class="cw-shell-frame">${sidebarHtml}<div class="cw-shell-content-col">${topbarHtml}<main class="cw-shell-main" data-testid="app-shell-main">${mainHtml}</main>${overlayHtml}</div></div>${bottomTabsHtml}</div>`;
}

function hasExistingAppShellMarkup(rawHtml: string): boolean {
  return rawHtml.includes('data-cowok-app-shell="true"') || /<(?:nav|aside)\b/i.test(rawHtml);
}

function getSortedPrimaryScreens(nodes: ReadonlyArray<WorkbenchNode>): WorkbenchNode[] {
  return nodes
    .filter(isPrimaryNavScreen)
    .slice()
    .sort((a, b) => (a.posX !== b.posX ? a.posX - b.posX : a.posY - b.posY));
}

function resolvePortalAndBrandLabels(
  portalKey: string | undefined,
  projectTitle: string | undefined,
  portalLabelFallback: string
): { brandTitle: string; portalLabel: string } {
  const normalizedPortal = portalKey && portalKey !== "default" ? portalKey : portalLabelFallback;
  return { brandTitle: projectTitle?.trim() || portalLabelFallback, portalLabel: normalizedPortal };
}

function injectPrimaryCtaNavAttr(bodyHtml: string, nextScreenKey?: string): string {
  if (!nextScreenKey || !bodyHtml.includes('data-ff-id="ff-action-cta"') || bodyHtml.includes("data-cowok-nav=")) {
    return bodyHtml;
  }
  return bodyHtml.replace(
    /data-ff-id="ff-action-cta"/,
    `data-ff-id="ff-action-cta" data-cowok-nav="${escapeHtmlAttr(nextScreenKey)}"`
  );
}

export function composeAppShellPreviewHtml(opts: ComposeAppShellPreviewOpts): string {
  const { enabled, selectedNode, nodes, transitions, viewportPreset, portalKey, projectTitle, rawHtml, parentScreenHtml, labels } = opts;
  if (!enabled || !selectedNode || !rawHtml.trim() || hasExistingAppShellMarkup(rawHtml)) return rawHtml;
  const variant = resolveShellVariant(selectedNode, viewportPreset);
  if (variant === "chromeless") return rawHtml;
  const primaryScreens = getSortedPrimaryScreens(nodes);
  if (primaryScreens.length === 0 && selectedNode.nodeType !== "modal") return rawHtml;
  const parentNode = selectedNode.nodeType === "modal" ? resolveParentScreenNode(selectedNode, nodes, transitions, primaryScreens) : null;
  const activeNavScreenId = parentNode?.id ?? (isPrimaryNavScreen(selectedNode) ? selectedNode.id : primaryScreens[0]?.id ?? null);
  const firstTarget = transitions
    .filter((tr) => tr.sourceNodeId === selectedNode.id)
    .map((tr) => nodes.find((n) => n.id === tr.targetNodeId))
    .find((n): n is WorkbenchNode => Boolean(n));
  const pageParts = extractHtmlDocumentParts(rawHtml);
  const enrichedParts = { ...pageParts, bodyInnerHtml: injectPrimaryCtaNavAttr(pageParts.bodyInnerHtml, firstTarget?.screenKey) };
  const ctx = renderContextualMainAndModal({ selectedNode, parentNode, pageParts: enrichedParts, parentScreenHtml, labels });
  const { brandTitle, portalLabel } = resolvePortalAndBrandLabels(portalKey, projectTitle, labels.portalLabel);
  const shellBody = buildShellBodyMarkup({ variant, brandTitle, portalLabel, selectedNode, activeNavScreenId, primaryScreens, nodes, transitions, mainHtml: ctx.mainHtml, overlayHtml: ctx.overlayHtml, labels });
  const langAttr = labels.lang ? ` lang="${escapeHtmlAttr(labels.lang)}"` : "";
  return `<!doctype html><html${langAttr}><head><meta charset="utf-8">${buildAppShellStyles(variant)}\n${ctx.extraStyles}\n${pageParts.stylesHtml}\n${SHELL_BODY_RESET_STYLE}</head><body class="cw-shell-body" data-ff-substate="${escapeHtmlAttr(pageParts.bodySubstateAttr)}">${shellBody}</body></html>`;
}
