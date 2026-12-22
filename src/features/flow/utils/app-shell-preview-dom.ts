// @story 17.11, 18.2
// @implements DOM sanitization, deliverable-aware 4-state stripping & navigation binding helpers for App Shell preview
import type { WorkbenchNode, WorkbenchTransition } from "../store/flow-workbench-types";
import { escapeHtmlAttr } from "./html-sandbox-sanitizer";

const VALID_SUBSTATE_VALUES = new Set(["DEFAULT", "LOADING", "EMPTY", "ERROR"]);
const MAX_SUBSTATE_STRIP_TEXT_LEN = 96;
const MIN_SUBSTATE_LABELS_MATCH = 3;
const MAX_SUBSTATE_STRIP_ITEMS = 8;
const MAX_BALANCED_REMOVE_PASSES = 20;
export const SUBSTATE_TEXT_ALIASES: Record<string, string> = {
  // en & vi
  default: "default",
  "mặc định": "default",
  loading: "loading",
  "đang tải": "loading",
  empty: "empty",
  "trống": "empty",
  "dữ liệu trống": "empty",
  error: "error",
  "lỗi": "error",
  // zh
  "默认": "default",
  "加载中": "loading",
  "空状态": "empty",
  "错误": "error",
  // ja
  "デフォルト": "default",
  "読み込み中": "loading",
  "空": "empty",
  "エラー": "error",
  // ko
  "기본": "default",
  "불러오는 중": "loading",
  "비어 있음": "empty",
  "오류": "error",
  // fr
  "défaut": "default",
  chargement: "loading",
  vide: "empty",
  erreur: "error",
  // es
  predeterminado: "default",
  cargando: "loading",
  "vacío": "empty",
  // pt
  "padrão": "default",
  carregando: "loading",
  vazio: "empty",
  erro: "error",
  // it
  predefinito: "default",
  caricamento: "loading",
  vuoto: "empty",
  errore: "error",
};
const NON_APP_DELIVERABLE_KINDS = new Set([
  "deck",
  "presentation",
  "slides",
  "slideshow",
  "pitch-deck",
  "website",
  "landing",
  "landing-page",
  "marketing",
  "marketing-site",
]);

export function hasAuthenticAppShellChrome(rawHtml: string): boolean {
  if (!rawHtml || !rawHtml.trim()) return false;
  if (/\bdata-cowok-app-shell\b/i.test(rawHtml)) return true;
  if (/\bdata-cowok-shell\b/i.test(rawHtml)) return true;
  if (/\bclass=["'][^"']*\b(?:app-shell|cowok-app-frame|cw-shell-root)\b[^"']*["']/i.test(rawHtml)) {
    return true;
  }
  const hasAsideAndMainOrHeader = /<aside\b/i.test(rawHtml) && /<(?:header|nav|main)\b/i.test(rawHtml);
  const hasHeaderAndMainNav = /<header\b/i.test(rawHtml) && /<nav\b/i.test(rawHtml) && /<main\b/i.test(rawHtml);
  return hasAsideAndMainOrHeader || hasHeaderAndMainNav;
}

export function isAppDeliverablePreview(
  deliverableKind: string | undefined,
  rawHtml: string
): boolean {
  const explicit = deliverableKind?.trim().toLowerCase();
  if (explicit) {
    if (explicit === "app" || explicit === "app-flow" || explicit === "webapp") return true;
    if (NON_APP_DELIVERABLE_KINDS.has(explicit)) return false;
  }
  if (/\bdata-cowok-deck-protocol=["']?1["']?/i.test(rawHtml)) return false;
  const attrMatch = /\bdata-deliverable-kind=["']([^"']+)["']/i.exec(rawHtml);
  if (attrMatch?.[1] && NON_APP_DELIVERABLE_KINDS.has(attrMatch[1].trim().toLowerCase())) {
    return false;
  }
  return true;
}

function normalizeNavMatchPath(rawPath: string | null | undefined): string {
  const trimmed = (rawPath || "").trim().replace(/^#/, "").split("?")[0]?.trim() || "";
  if (!trimmed || trimmed === "#" || /^https?:\/\//i.test(trimmed) || /^javascript:/i.test(trimmed)) {
    return "";
  }
  const lower = trimmed.toLowerCase();
  return lower.length > 1 ? lower.replace(/\/+$/, "") : lower;
}

function resolveNavTargetNode(
  el: Element,
  nodes: ReadonlyArray<WorkbenchNode>,
  insideLandmark: boolean
): WorkbenchNode | null {
  const screenAttr = (
    el.getAttribute("data-screen") ||
    el.getAttribute("data-screen-key") ||
    el.getAttribute("data-target-screen") ||
    ""
  )
    .trim()
    .toLowerCase();
  if (screenAttr) {
    const byAttr = nodes.find(
      (n) => n.screenKey.toLowerCase() === screenAttr || n.id.toLowerCase() === screenAttr
    );
    if (byAttr) return byAttr;
  }
  const routeCand = normalizeNavMatchPath(
    el.getAttribute("data-route") || el.getAttribute("data-href") || el.getAttribute("href")
  );
  if (routeCand) {
    const byRoute = nodes.find((n) => {
      const rp = normalizeNavMatchPath(n.routePath);
      const sk = `/${n.screenKey.toLowerCase()}`;
      return rp === routeCand || sk === routeCand || n.screenKey.toLowerCase() === routeCand;
    });
    if (byRoute) return byRoute;
  }
  if (!insideLandmark) return null;
  const label = (el.textContent || "").trim().toLowerCase();
  if (!label) return null;
  const titleMatches = nodes.filter(
    (n) => n.title.trim().toLowerCase() === label || n.screenKey.trim().toLowerCase() === label
  );
  return titleMatches.length === 1 ? titleMatches[0] ?? null : null;
}

export function resolveSubstateToken(raw: string | null | undefined): string | null {
  const key = (raw || "").trim().toLowerCase();
  return key ? (SUBSTATE_TEXT_ALIASES[key] ?? null) : null;
}

function collectSubstateToken(item: Element): string | null {
  const tabAttr = resolveSubstateToken(item.getAttribute("data-cowok-tab"));
  if (tabAttr) return tabAttr;
  const subAttr = resolveSubstateToken(item.getAttribute("data-substate") || item.getAttribute("data-ff-substate"));
  if (subAttr) return subAttr;
  return resolveSubstateToken(item.textContent);
}

function removeEmptyNonLandmarkAncestors(start: Element | null): void {
  let cur = start;
  while (cur && cur.isConnected) {
    const tag = cur.tagName.toLowerCase();
    if (["html", "body", "main", "header", "footer", "aside", "section", "article"].includes(tag)) break;
    if (cur.children.length > 0 || (cur.textContent || "").trim().length > 0) break;
    const next = cur.parentElement;
    cur.remove();
    cur = next;
  }
}

function stripMixedSubstateControlGroups(doc: Document): boolean {
  let mutated = false;
  const groups = new Map<Element, Array<{ el: Element; tok: string }>>();
  const selector = "[data-cowok-tab], button, a, [role='button'], [role='tab'], [role='radio'], [data-substate], [data-ff-substate]";
  doc.querySelectorAll(selector).forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "body" || el.hasAttribute("data-cowok-tab-panel") || el.hasAttribute("data-cowok-panel")) return;
    if (el.querySelector("main, aside, table, textarea, select, [data-cowok-tab-panel], [data-cowok-panel]")) return;
    const tok = collectSubstateToken(el);
    if (!tok) return;
    const scope = el.closest('[data-cowok-motion="tabs"]') ?? el.parentElement ?? doc.body;
    if (!scope) return;
    const list = groups.get(scope) ?? [];
    list.push({ el, tok });
    groups.set(scope, list);
  });
  for (const entries of groups.values()) {
    const distinct = new Set(entries.map((e) => e.tok));
    if (distinct.size < MIN_SUBSTATE_LABELS_MATCH) continue;
    for (const { el } of entries) {
      if (!el.isConnected) continue;
      const parent = el.parentElement;
      el.remove();
      removeEmptyNonLandmarkAncestors(parent);
      mutated = true;
    }
  }
  return mutated;
}

function isInlineSubstateControlStrip(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === "html" || tag === "body" || tag === "main") return false;
  if (el.querySelector("main, aside, table, textarea, select, input:not([type='radio']):not([type='checkbox'])")) {
    return false;
  }
  const textLen = (el.textContent || "").trim().length;
  if (textLen === 0 || textLen > MAX_SUBSTATE_STRIP_TEXT_LEN) return false;
  const interactive = Array.from(
    el.querySelectorAll(
      "button, a, [role='button'], [role='tab'], [role='radio'], [data-substate], [data-ff-substate], label"
    )
  );
  const candidates = interactive.length >= MIN_SUBSTATE_LABELS_MATCH ? interactive : Array.from(el.children);
  if (candidates.length < MIN_SUBSTATE_LABELS_MATCH || candidates.length > MAX_SUBSTATE_STRIP_ITEMS) {
    return false;
  }
  const matchedTokens = new Set<string>();
  for (const item of candidates) {
    const tok = collectSubstateToken(item);
    if (tok) matchedTokens.add(tok);
  }
  return matchedTokens.size >= MIN_SUBSTATE_LABELS_MATCH;
}

function removeBalancedMarkerBlockRegex(html: string, markerAttrRe: RegExp): string {
  let out = html;
  for (let guard = 0; guard < MAX_BALANCED_REMOVE_PASSES; guard += 1) {
    const match = markerAttrRe.exec(out);
    if (!match || match.index === undefined) break;
    const tagMatch = /^<([a-zA-Z0-9-]+)\b/i.exec(out.slice(match.index));
    const openTagEnd = out.indexOf(">", match.index);
    if (!tagMatch || openTagEnd < 0) break;
    if (out[openTagEnd - 1] === "/") {
      out = out.slice(0, match.index) + out.slice(openTagEnd + 1);
      continue;
    }
    const closeEnd = findBalancedCloseEnd(out, tagMatch[1].toLowerCase(), openTagEnd + 1);
    if (closeEnd < 0) break;
    out = out.slice(0, match.index) + out.slice(closeEnd);
  }
  return out;
}

function findBalancedCloseEnd(html: string, tagName: string, searchFrom: number): number {
  const tagRe = new RegExp(`</?${tagName}\\b[^>]*>`, "gi");
  tagRe.lastIndex = searchFrom;
  let depth = 1;
  let m: RegExpExecArray | null = tagRe.exec(html);
  while (m) {
    if (m[0].startsWith("</")) depth -= 1;
    else if (!m[0].endsWith("/>")) depth += 1;
    if (depth === 0) return tagRe.lastIndex;
    m = tagRe.exec(html);
  }
  return -1;
}

function stripSubstateBarsRegexFallback(html: string, stripSubstateAttrs: boolean): string {
  let out = removeBalancedMarkerBlockRegex(
    html,
    /<[a-zA-Z0-9-]+\b[^>]*\b(?:data-cowok-substate-bar|data-ff-substate-bar|data-substate-bar)\b[^>]*>/i
  );
  out = removeBalancedMarkerBlockRegex(
    out,
    /<[a-zA-Z0-9-]+\b[^>]*\bclass=["'][^"']*\b(?:cowok-substate-bar|substate-bar|substate-switcher)\b[^"']*["'][^>]*>/i
  );
  if (stripSubstateAttrs) {
    out = out.replace(/\s+data-ff-substate=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }
  return out;
}

export function injectPrimaryCtaNavAttr(bodyHtml: string, nextScreenKey?: string): string {
  if (!nextScreenKey || !bodyHtml.includes('data-ff-id="ff-action-cta"') || bodyHtml.includes("data-cowok-nav=")) {
    return bodyHtml;
  }
  return bodyHtml.replace(
    /data-ff-id="ff-action-cta"/,
    `data-ff-id="ff-action-cta" data-cowok-nav="${escapeHtmlAttr(nextScreenKey)}"`
  );
}

export function findFirstOutgoingScreen(
  selectedNode: WorkbenchNode | null,
  nodes: ReadonlyArray<WorkbenchNode>,
  transitions: ReadonlyArray<WorkbenchTransition>
): WorkbenchNode | undefined {
  if (!selectedNode) return undefined;
  return transitions
    .filter((tr) => tr.sourceNodeId === selectedNode.id)
    .map((tr) => nodes.find((n) => n.id === tr.targetNodeId))
    .find((n): n is WorkbenchNode => Boolean(n));
}

function stripInlineSubstateBars(doc: Document, stripSubstateAttrs: boolean, ensureAppBodySubstate: boolean, hasFullDoc: boolean): boolean {
  let mutated = false;
  doc.querySelectorAll("[data-cowok-substate-bar], [data-ff-substate-bar], [data-substate-bar], .cowok-substate-bar, .substate-bar, .substate-switcher").forEach((el) => {
    el.remove();
    mutated = true;
  });
  for (const container of Array.from(doc.querySelectorAll("div, nav, section, header, footer, aside, ul, ol, p, form, fieldset")).reverse()) {
    if (container.isConnected && isInlineSubstateControlStrip(container)) {
      container.remove();
      mutated = true;
    }
  }
  if (stripMixedSubstateControlGroups(doc)) mutated = true;
  if (stripSubstateAttrs) {
    doc.querySelectorAll("[data-ff-substate]").forEach((el) => {
      el.removeAttribute("data-ff-substate");
      mutated = true;
    });
  } else if (ensureAppBodySubstate && hasFullDoc && doc.body) {
    const existingSub = doc.body.getAttribute("data-ff-substate")?.trim().toUpperCase();
    if (!existingSub || !VALID_SUBSTATE_VALUES.has(existingSub)) {
      doc.body.setAttribute("data-ff-substate", "DEFAULT");
      mutated = true;
    }
  }
  return mutated;
}

function bindDocumentNavLinks(
  doc: Document,
  selectedNode: WorkbenchNode,
  nodes: ReadonlyArray<WorkbenchNode>,
  transitions: ReadonlyArray<WorkbenchTransition>
): boolean {
  let mutated = false;
  const firstTarget = findFirstOutgoingScreen(selectedNode, nodes, transitions);
  if (firstTarget) {
    doc.querySelectorAll('[data-ff-id="ff-action-cta"]').forEach((cta) => {
      if (!cta.hasAttribute("data-cowok-nav")) {
        cta.setAttribute("data-cowok-nav", firstTarget.screenKey);
        mutated = true;
      }
    });
  }
  doc.querySelectorAll(
    "a[href], [data-href], [data-route], [data-screen], [data-screen-key], nav a, nav button, aside a, aside button, [data-cowok-shell] a, [data-cowok-shell] button, .app-shell a, .app-shell button, .cowok-app-frame a, .cowok-app-frame button"
  ).forEach((el) => {
    if (el.hasAttribute("data-cowok-nav")) return;
    const insideLandmark = Boolean(el.closest("nav, aside"));
    const matched = resolveNavTargetNode(el, nodes, insideLandmark);
    if (!matched) return;
    el.setAttribute("data-cowok-nav", matched.screenKey);
    if (insideLandmark && matched.id === selectedNode.id) {
      const navRoot = el.closest("nav, aside");
      if (navRoot && !navRoot.querySelector('[aria-current="page"]')) el.setAttribute("aria-current", "page");
    }
    mutated = true;
  });
  return mutated;
}

export function transformHtmlPreviewDom(opts: {
  rawHtml: string;
  stripSubstateAttrs: boolean;
  ensureAppBodySubstate: boolean;
  syncNavBindings: boolean;
  selectedNode: WorkbenchNode | null;
  nodes: ReadonlyArray<WorkbenchNode>;
  transitions: ReadonlyArray<WorkbenchTransition>;
}): string {
  const { rawHtml, stripSubstateAttrs, ensureAppBodySubstate, syncNavBindings, selectedNode, nodes, transitions } = opts;
  if (typeof DOMParser === "undefined") {
    const fallback = stripSubstateBarsRegexFallback(rawHtml, stripSubstateAttrs);
    const firstTarget = syncNavBindings ? findFirstOutgoingScreen(selectedNode, nodes, transitions) : undefined;
    return firstTarget ? injectPrimaryCtaNavAttr(fallback, firstTarget.screenKey) : fallback;
  }
  const hasFullDoc = /<(?:!doctype|html|head|body)\b/i.test(rawHtml);
  const doc = new DOMParser().parseFromString(rawHtml, "text/html");
  let mutated = stripInlineSubstateBars(doc, stripSubstateAttrs, ensureAppBodySubstate, hasFullDoc);
  if (syncNavBindings && selectedNode) {
    mutated = bindDocumentNavLinks(doc, selectedNode, nodes, transitions) || mutated;
  }
  if (!mutated) return rawHtml;
  if (!hasFullDoc) {
    const headStyles = Array.from(doc.head?.querySelectorAll("style") ?? [])
      .map((s) => s.outerHTML)
      .join("\n");
    return headStyles ? `${headStyles}\n${doc.body.innerHTML}` : doc.body.innerHTML;
  }
  const doctypePrefix = /<!doctype/i.test(rawHtml) ? "<!doctype html>" : "";
  return `${doctypePrefix}${doc.documentElement.outerHTML}`;
}
