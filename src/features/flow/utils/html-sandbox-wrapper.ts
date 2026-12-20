// @story 04.1, 04.5, 05.1
// @implements AC-02 (Option CSP-B: DOMParser-Only Zero-Network default-src 'none' + CSPRNG Script Nonce & Real Async SHA-256)
import {
  HostToIframeMessageSchema,
  IframeToHostMessageSchema,
  type HostToIframeMessage,
  type IframeToHostMessage,
} from "../../../lib/validations/flow-workbench";
import {
  buildByteZeroBridgeScript,
  computeArtifactSha256,
  computeArtifactSha256Sync,
  generateBootSecret,
  generateEpochNonce,
  type SandboxSubStateLabels,
} from "./html-sandbox-bridge";
import { SKETCH_ART_CSS_TEXT } from "./html-sandbox-dom-snippets";
import {
  escapeHtmlAttr,
  prepareHtmlForApplyBridge,
  sanitizeCssContent,
  sanitizeViaDomParser,
  validateUserHtmlPayload,
} from "./html-sandbox-sanitizer";
import {
  buildPresentationExportHtml,
  buildPreviewDocumentHtml,
  type PreviewDocumentLabels,
} from "./html-preview-document";
import { getStartupDesignCdnCspAllowlist, parseDesignCdnCspAllowlist } from "./html-sandbox-svg-policy";

export {
  HostToIframeMessageSchema,
  IframeToHostMessageSchema,
  buildPresentationExportHtml,
  buildPreviewDocumentHtml,
  computeArtifactSha256,
  computeArtifactSha256Sync,
  generateBootSecret,
  generateEpochNonce,
  prepareHtmlForApplyBridge,
  sanitizeCssContent,
  validateUserHtmlPayload,
};
export type { HostToIframeMessage, IframeToHostMessage, PreviewDocumentLabels, SandboxSubStateLabels };

export const IFRAME_SANDBOX_PERMISSIONS = "allow-scripts allow-forms" as const;
const DOM_ANCHOR_HASH_LEN = 16;
const SAFE_CSP_NONCE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function buildStrictOfflineCspWithAllowlist(scriptNonce: string, allowlistRaw?: string): string {
  if (!SAFE_CSP_NONCE_RE.test(scriptNonce)) {
    throw new Error("Invalid CSP script nonce");
  }
  const origins =
    allowlistRaw !== undefined ? parseDesignCdnCspAllowlist(allowlistRaw) : getStartupDesignCdnCspAllowlist();
  const extra = origins.length > 0 ? ` ${origins.join(" ")}` : "";
  return `default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; style-src 'nonce-${scriptNonce}'${extra}; img-src data: blob:${extra}; font-src data:${extra}; script-src 'nonce-${scriptNonce}';`;
}

export function buildStrictOfflineCsp(scriptNonce: string): string {
  return buildStrictOfflineCspWithAllowlist(scriptNonce);
}

export const STRICT_OFFLINE_CSP =
  "default-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; style-src 'none'; img-src data: blob:; font-src data:; script-src 'none';";

export type IsolatedPreviewThemeMode = "sketch-paper" | "neutral-light" | "neutral-dark" | "inherit-host";

export interface WrapUserHtmlOptions {
  epoch?: number;
  bootSecret?: string;
  scriptNonce?: string;
  artifactSha256?: string;
  domAnchorHash?: string;
  parentOrigin?: string;
  subStateLabels?: SandboxSubStateLabels;
  isolatedThemeMode?: IsolatedPreviewThemeMode;
  enableZoomGestures?: boolean;
  externalBridgeScriptUrl?: string;
}

const ISOLATED_THEME_TOKEN_MAP: Record<Exclude<IsolatedPreviewThemeMode, "inherit-host">, Record<string, string>> = {
  "sketch-paper": {
    "--bg-surface": "#FFFDF8",
    "--bg-canvas": "#FAF9F6",
    "--bg-subtle": "#F3F1EC",
    "--bg-selected": "#E8F0FE",
    "--bg-workspace": "#FAF9F6",
    "--text-primary": "#2E2D2B",
    "--text-secondary": "#5C5852",
    "--text-muted": "#736F68",
    "--action-primary": "#18181B",
    "--action-primary-fg": "#FFFFFF",
    "--text-on-action": "#FFFFFF",
    "--border-default": "#D4D0C8",
    "--border-strong": "#9E9990",
    "--border-subtle": "#E6E3DC",
    "--human-accent": "#2563EB",
    "--agent-accent": "#7C3AED",
    "--state-success": "#15803D",
    "--state-info": "#1D4ED8",
    "--state-warning": "#B45309",
    "--state-danger": "#B91C1C",
    "--radius-none": "0px",
    "--radius-xs": "4px",
    "--radius-sm": "6px",
    "--radius-md": "10px",
    "--radius-pill": "9999px",
  },
  "neutral-light": {
    "--bg-surface": "#FFFFFF",
    "--bg-canvas": "#F8FAFC",
    "--bg-subtle": "#F1F5F9",
    "--bg-selected": "#EFF6FF",
    "--bg-workspace": "#FFFFFF",
    "--text-primary": "#0F172A",
    "--text-secondary": "#475569",
    "--text-muted": "#64748B",
    "--action-primary": "#2563EB",
    "--action-primary-fg": "#FFFFFF",
    "--text-on-action": "#FFFFFF",
    "--border-default": "#CBD5E1",
    "--border-strong": "#94A3B8",
    "--border-subtle": "#E2E8F0",
    "--human-accent": "#2563EB",
    "--agent-accent": "#7C3AED",
    "--state-success": "#16A34A",
    "--state-info": "#2563EB",
    "--state-warning": "#D97706",
    "--state-danger": "#DC2626",
    "--radius-none": "0px",
    "--radius-xs": "4px",
    "--radius-sm": "6px",
    "--radius-md": "10px",
    "--radius-pill": "9999px",
  },
  "neutral-dark": {
    "--bg-surface": "#111827",
    "--bg-canvas": "#090D16",
    "--bg-subtle": "#1E293B",
    "--bg-selected": "#1E3A5F",
    "--bg-workspace": "#0F172A",
    "--text-primary": "#F8FAFC",
    "--text-secondary": "#CBD5E1",
    "--text-muted": "#94A3B8",
    "--action-primary": "#3B82F6",
    "--action-primary-fg": "#FFFFFF",
    "--text-on-action": "#FFFFFF",
    "--border-default": "#334155",
    "--border-strong": "#475569",
    "--border-subtle": "#1E293B",
    "--human-accent": "#60A5FA",
    "--agent-accent": "#A78BFA",
    "--state-success": "#22C55E",
    "--state-info": "#60A5FA",
    "--state-warning": "#F59E0B",
    "--state-danger": "#EF4444",
    "--radius-none": "0px",
    "--radius-xs": "4px",
    "--radius-sm": "6px",
    "--radius-md": "10px",
    "--radius-pill": "9999px",
  },
};

const SANDBOX_PROPAGATED_THEME_TOKENS = [
  "--bg-surface",
  "--bg-canvas",
  "--bg-subtle",
  "--bg-selected",
  "--bg-workspace",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--action-primary",
  "--action-primary-fg",
  "--text-on-action",
  "--border-default",
  "--border-strong",
  "--border-subtle",
  "--human-accent",
  "--agent-accent",
  "--state-success",
  "--state-info",
  "--state-warning",
  "--state-danger",
  "--radius-none",
  "--radius-xs",
  "--radius-sm",
  "--radius-md",
  "--radius-pill",
  "--shadow-sm",
  "--shadow-md",
  "--font-heading",
  "--font-sans",
] as const;

function buildPreviewThemeTokenStyle(
  scriptNonce: string,
  isolatedThemeMode: IsolatedPreviewThemeMode = "neutral-light",
): string {
  if (isolatedThemeMode !== "inherit-host") {
    const preset = ISOLATED_THEME_TOKEN_MAP[isolatedThemeMode];
    const colorScheme = isolatedThemeMode === "neutral-dark" ? "dark" : "light";
    const decls = Object.entries(preset).map(([k, v]) => `${k}:${v}`);
    decls.push(`color-scheme:${colorScheme}`);
    return `<style nonce="${escapeHtmlAttr(scriptNonce)}">:root{${decls.join(";")}}</style>`;
  }
  if (typeof document === "undefined" || typeof getComputedStyle !== "function" || !document.documentElement) {
    return "";
  }
  const style = getComputedStyle(document.documentElement);
  const decls: string[] = [];
  for (const token of SANDBOX_PROPAGATED_THEME_TOKENS) {
    const val = style.getPropertyValue(token).trim();
    if (val && val.length <= 160 && !/[;{}]/.test(val) && sanitizeCssContent(val)) {
      decls.push(`${token}:${val}`);
    }
  }
  if (decls.length === 0) return "";
  return `<style nonce="${escapeHtmlAttr(scriptNonce)}">:root{${decls.join(";")}}</style>`;
}

export function wrapUserHtmlSrcDoc(rawHtml: string, opts?: WrapUserHtmlOptions): string {
  const epoch = opts?.epoch ?? generateEpochNonce();
  const bootSecret = opts?.bootSecret ?? generateBootSecret();
  const scriptNonce = opts?.scriptNonce ?? generateBootSecret();
  const artifactSha256 = opts?.artifactSha256 ?? computeArtifactSha256Sync(rawHtml);
  const domAnchorHash = opts?.domAnchorHash ?? artifactSha256.slice(0, DOM_ANCHOR_HASH_LEN);
  const parentOrigin =
    opts?.parentOrigin ??
    (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null"
      ? window.location.origin
      : undefined);

  const isSketchPaper = opts?.isolatedThemeMode === "sketch-paper";
  const bridgeScript = buildByteZeroBridgeScript({
    epoch,
    bootSecret,
    scriptNonce,
    artifactSha256,
    domAnchorHash,
    parentOrigin,
    subStateLabels: opts?.subStateLabels,
    initialStageSkin: isSketchPaper ? "sketch-paper" : "brand-color",
    enableZoomGestures: opts?.enableZoomGestures,
    externalBridgeScriptUrl: opts?.externalBridgeScriptUrl,
  });
  const cspDirective = buildStrictOfflineCsp(scriptNonce);
  const themeStyle = opts?.isolatedThemeMode
    ? buildPreviewThemeTokenStyle(scriptNonce, opts.isolatedThemeMode)
    : "";
  const headPrefix = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(cspDirective)}">${themeStyle}${bridgeScript}`;
  return sanitizeViaDomParser(rawHtml, headPrefix, scriptNonce, {
    htmlStageSkin: isSketchPaper ? "sketch-paper" : undefined,
    sketchPaperCss: isSketchPaper ? SKETCH_ART_CSS_TEXT : undefined,
  });
}
