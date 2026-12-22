// @story 04.1, 04.4, 05.1, 18.2
// @implements Thin cohesive facade for App-Shell-First Interactive Sketch & Contextual Modal Overlay Composer
import type { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-types";
import { normalizeViewportPreset, type ViewportPreset } from "../../../lib/validations/screen-fixture";
import { escapeHtmlAttr } from "./html-sandbox-sanitizer";
import {
  hasAuthenticAppShellChrome,
  injectPrimaryCtaNavAttr,
  isAppDeliverablePreview,
  transformHtmlPreviewDom,
} from "./app-shell-preview-dom";
import {
  buildAppShellStyles,
  buildShellBodyMarkup,
  extractHtmlDocumentParts,
  getSortedPrimaryScreens,
  renderContextualMainAndModal,
  resolveParentScreenNode,
  resolvePortalAndBrandLabels,
  SHELL_BODY_RESET_STYLE,
} from "./app-shell-preview-chrome";

export { hasAuthenticAppShellChrome, isAppDeliverablePreview };

const STANDALONE_AUTH_PREFIXES = ["/login", "/signup", "/register", "/auth", "/onboarding", "/signin", "/forgot-password"];
const DECK_DELIVERABLE_KINDS = new Set(["deck", "presentation", "slides", "slide-cms"]);
const EXPLICIT_SHELL_VARIANTS = new Set(["sidebar-topbar", "topbar", "mobile-tabs"]);

export type AppShellLayoutVariant = "sidebar-topbar" | "topbar" | "mobile-tabs" | "chromeless";

export type PreviewDeliverableKind =
  | "app-flow"
  | "app"
  | "website"
  | "deck"
  | "marketing"
  | "landing"
  | "presentation"
  | string;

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
  deliverableKind?: PreviewDeliverableKind;
  portalKey?: string;
  projectTitle?: string;
  rawHtml: string;
  parentScreenHtml?: string;
  labels: AppShellComposerLabels;
}

function isPrimaryNavScreen(node: WorkbenchNode): boolean {
  return node.nodeType === "screen" && !node.screenKey.startsWith("edge-") && !node.screenKey.startsWith("fmea-");
}

function resolveShellVariant(
  selectedNode: WorkbenchNode,
  viewportPreset: ViewportPreset | "desktop" | "tablet" | "mobile" | undefined
): AppShellLayoutVariant {
  const explicit = selectedNode.sharedAppShellId?.trim().toLowerCase();
  if (explicit === "chromeless" || explicit === "none") return "chromeless";
  if (explicit && EXPLICIT_SHELL_VARIANTS.has(explicit)) return explicit as AppShellLayoutVariant;
  const normalizedVp = normalizeViewportPreset(viewportPreset);
  if (normalizedVp === "mobile-390" || normalizedVp === "fold-outer-344") return "mobile-tabs";
  const route = (selectedNode.routePath || "").trim().toLowerCase();
  if (STANDALONE_AUTH_PREFIXES.some((prefix) => route === prefix || route.startsWith(`${prefix}/`))) return "chromeless";
  return "sidebar-topbar";
}

function resolveBypassedHtml(opts: ComposeAppShellPreviewOpts): string | null {
  const { selectedNode, nodes, transitions, viewportPreset, deliverableKind, rawHtml } = opts;
  if (!selectedNode) return rawHtml;
  const isAppDeliverable = isAppDeliverablePreview(deliverableKind, rawHtml);
  const explicitKind = deliverableKind?.trim().toLowerCase() ?? "";
  const hasExplicitShell = Boolean(selectedNode.sharedAppShellId && EXPLICIT_SHELL_VARIANTS.has(selectedNode.sharedAppShellId.trim().toLowerCase()));
  if (hasAuthenticAppShellChrome(rawHtml)) {
    return transformHtmlPreviewDom({ rawHtml, stripSubstateAttrs: !isAppDeliverable, ensureAppBodySubstate: isAppDeliverable, syncNavBindings: true, selectedNode, nodes, transitions });
  }
  if (!isAppDeliverable && (DECK_DELIVERABLE_KINDS.has(explicitKind) || !hasExplicitShell)) {
    return transformHtmlPreviewDom({ rawHtml, stripSubstateAttrs: true, ensureAppBodySubstate: false, syncNavBindings: true, selectedNode, nodes, transitions });
  }
  const variant = resolveShellVariant(selectedNode, viewportPreset);
  if (variant === "chromeless") {
    return transformHtmlPreviewDom({ rawHtml, stripSubstateAttrs: !isAppDeliverable, ensureAppBodySubstate: false, syncNavBindings: false, selectedNode, nodes, transitions });
  }
  const primaryScreens = getSortedPrimaryScreens(nodes);
  if (primaryScreens.length === 0 && selectedNode.nodeType !== "modal") {
    return transformHtmlPreviewDom({ rawHtml, stripSubstateAttrs: !isAppDeliverable, ensureAppBodySubstate: false, syncNavBindings: true, selectedNode, nodes, transitions });
  }
  return null;
}

export function composeAppShellPreviewHtml(opts: ComposeAppShellPreviewOpts): string {
  const { enabled, selectedNode, nodes, transitions, viewportPreset, deliverableKind, portalKey, projectTitle, rawHtml, parentScreenHtml, labels } = opts;
  if (!selectedNode || !rawHtml.trim()) return rawHtml;
  const isAppDeliverable = isAppDeliverablePreview(deliverableKind, rawHtml);
  if (!enabled) {
    return transformHtmlPreviewDom({
      rawHtml,
      stripSubstateAttrs: !isAppDeliverable,
      ensureAppBodySubstate: isAppDeliverable && /<(?:!doctype|html|head|body)\b/i.test(rawHtml),
      syncNavBindings: false,
      selectedNode,
      nodes,
      transitions,
    });
  }
  const bypassed = resolveBypassedHtml(opts);
  if (bypassed !== null) return bypassed;

  const variant = resolveShellVariant(selectedNode, viewportPreset);
  const primaryScreens = getSortedPrimaryScreens(nodes);
  const cleanedRawHtml = transformHtmlPreviewDom({ rawHtml, stripSubstateAttrs: !isAppDeliverable, ensureAppBodySubstate: false, syncNavBindings: false, selectedNode, nodes, transitions });
  const parentNode = selectedNode.nodeType === "modal" ? resolveParentScreenNode(selectedNode, nodes, transitions, primaryScreens) : null;
  const activeNavScreenId = parentNode?.id ?? (isPrimaryNavScreen(selectedNode) ? selectedNode.id : primaryScreens[0]?.id ?? null);
  const firstTarget = transitions.filter((tr) => tr.sourceNodeId === selectedNode.id).map((tr) => nodes.find((n) => n.id === tr.targetNodeId)).find((n): n is WorkbenchNode => Boolean(n));
  const pageParts = extractHtmlDocumentParts(cleanedRawHtml);
  const enrichedParts = { ...pageParts, bodyInnerHtml: injectPrimaryCtaNavAttr(pageParts.bodyInnerHtml, firstTarget?.screenKey) };
  const ctx = renderContextualMainAndModal({ selectedNode, parentNode, pageParts: enrichedParts, parentScreenHtml, labels });
  const { brandTitle, portalLabel } = resolvePortalAndBrandLabels(portalKey, projectTitle, labels.portalLabel);
  const shellBody = buildShellBodyMarkup({ variant, brandTitle, portalLabel, selectedNode, activeNavScreenId, primaryScreens, nodes, transitions, mainHtml: ctx.mainHtml, overlayHtml: ctx.overlayHtml, labels });
  const langAttr = labels.lang ? ` lang="${escapeHtmlAttr(labels.lang)}"` : "";
  const bodySubstateAttr = isAppDeliverable ? ` data-ff-substate="${escapeHtmlAttr(pageParts.bodySubstateAttr)}"` : "";
  return `<!doctype html><html${langAttr}><head><meta charset="utf-8">${buildAppShellStyles(variant)}\n${ctx.extraStyles}\n${pageParts.stylesHtml}\n${SHELL_BODY_RESET_STYLE}</head><body class="cw-shell-body"${bodySubstateAttr}>${shellBody}</body></html>`;
}
