// @story 17.8
// @implements AC-05, AC-06, AC-08 (Live 3D Preview Proxy, Loopback SSRF Validation & React Fiber Bridge Schemas)
import { z } from "zod";
import {
  resolveDefaultParamSpecsForFx,
  type CatalogMaterialItem,
  type FxStackEntry,
} from "./material-vault";

export const PROHIBITED_LIVE_PREVIEW_PORTS: ReadonlySet<number> = new Set([
  3689, 5000, 6333, 6334, 6379, 6380, 6381, 6382, 6383, 6390, 7000, 11434, 54321, 54322, 54323, 54324,
]);

const ALLOWED_LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost"]);
const MAX_HTML_PAYLOAD_CHARS = 2_000_000;
const MAX_URL_CHARS = 2_048;

export function validateLoopbackExternalTargetUrl(
  rawUrl: string
): { ok: true; normalizedUrl: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_CHARS) {
    return { ok: false, reason: "External target URL is empty or exceeds length limit." };
  }
  const lowerRaw = trimmed.toLowerCase();
  if (lowerRaw.includes("..") || lowerRaw.includes("%2e%2e") || lowerRaw.includes("\\")) {
    return { ok: false, reason: "Path traversal tokens are prohibited in external target URL." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid URL format." };
  }
  if (parsed.protocol !== "http:") {
    return { ok: false, reason: "Only http:// loopback URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Embedded credentials in URL are prohibited." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    return { ok: false, reason: "Host must be 127.0.0.1 or localhost." };
  }
  if (!parsed.port || !/^\d+$/.test(parsed.port)) {
    return { ok: false, reason: "An explicit TCP port is required." };
  }
  const effectivePort = Number.parseInt(parsed.port, 10);
  if (!Number.isInteger(effectivePort) || effectivePort < 1 || effectivePort > 65535) {
    return { ok: false, reason: "Invalid TCP port." };
  }
  if (PROHIBITED_LIVE_PREVIEW_PORTS.has(effectivePort)) {
    return { ok: false, reason: `Port ${effectivePort} is reserved/prohibited.` };
  }
  return { ok: true, normalizedUrl: parsed.toString() };
}

export const Detect3dRequestSchema = z.object({
  html: z.string().max(MAX_HTML_PAYLOAD_CHARS),
  files: z.array(z.string().max(512)).max(256).optional(),
});
export type Detect3dRequest = z.infer<typeof Detect3dRequestSchema>;

export const Detect3dResponseSchema = z.object({
  has3dFx: z.boolean(),
  requiresLocalHttp: z.boolean(),
  signals: z.array(z.string()),
  modeHint: z.enum(["inline-2d", "webgl-inline", "3d-http-preview"]),
});
export type Detect3dResponse = z.infer<typeof Detect3dResponseSchema>;

export const StartLivePreviewRequestSchema = z
  .object({
    html: z.string().max(MAX_HTML_PAYLOAD_CHARS).optional(),
    externalTargetUrl: z.string().max(MAX_URL_CHARS).optional(),
    entryPath: z.string().max(512).optional(),
    openInBrowser: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    const hasHtml = Boolean(val.html && val.html.trim().length > 0);
    const hasExt = Boolean(val.externalTargetUrl && val.externalTargetUrl.trim().length > 0);
    if (!hasHtml && !hasExt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Either html or externalTargetUrl must be provided.",
      });
    }
    if (hasExt && val.externalTargetUrl) {
      const check = validateLoopbackExternalTargetUrl(val.externalTargetUrl);
      if (!check.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["externalTargetUrl"],
          message: check.reason,
        });
      }
    }
  });
export type StartLivePreviewRequest = z.infer<typeof StartLivePreviewRequestSchema>;

export const StartLivePreviewResponseSchema = z.object({
  sessionId: z.string().min(1),
  previewUrl: z.string().min(1),
  externalTargetUrl: z.string().nullable().optional(),
  bridgeSecret: z.string().min(1),
  has3dFx: z.boolean(),
  launchedInBrowser: z.boolean(),
  expiresAtMs: z.number().nonnegative(),
});
export type StartLivePreviewResponse = z.infer<typeof StartLivePreviewResponseSchema>;

export const StopLivePreviewResponseSchema = z.object({
  stopped: z.boolean(),
  sessionId: z.string().nullable().optional(),
});
export type StopLivePreviewResponse = z.infer<typeof StopLivePreviewResponseSchema>;

export const VerifyLiveRequestSchema = z.object({
  html: z.string().max(MAX_HTML_PAYLOAD_CHARS).optional(),
  previewUrl: z.string().max(MAX_URL_CHARS).optional(),
  viewportWidth: z.number().int().min(240).max(3840).optional(),
  viewportHeight: z.number().int().min(240).max(2160).optional(),
});
export type VerifyLiveRequest = z.infer<typeof VerifyLiveRequestSchema>;

export const VerifyLiveResponseSchema = z.object({
  status: z.enum(["PASS", "FAIL", "BROWSER_BINARY_MISSING"]),
  previewUrl: z.string(),
  has3dFx: z.boolean(),
  shannonEntropy: z.number(),
  idlePixelDelta: z.number(),
  overflowX: z.number(),
  consoleErrorCount: z.number().int().nonnegative(),
  consoleErrors: z.array(z.string()).default([]),
  buttonChecksTotal: z.number().int().nonnegative(),
  buttonChecksPassed: z.number().int().nonnegative(),
  posterPngDataUrl: z.string().nullable().optional(),
  message: z.string(),
});
export type VerifyLiveResponse = z.infer<typeof VerifyLiveResponseSchema>;

const ReactFiberDebugSourceSchema = z.object({
  fileName: z.string().max(512).default(""),
  lineNumber: z.number().int().nonnegative().optional(),
  columnNumber: z.number().int().nonnegative().optional(),
});

export const ReactFiberSelectionEventSchema = z.object({
  type: z.literal("COWOK_REACT_FIBER_SELECT"),
  sessionId: z.string().min(1).max(128),
  bridgeSecret: z.string().min(1).max(256),
  componentName: z.string().min(1).max(160),
  propsSummary: z.string().max(1000).default(""),
  debugSource: ReactFiberDebugSourceSchema.nullable().optional(),
  selector: z.string().max(512).default(""),
  textPreview: z.string().max(400).default(""),
});
export type ReactFiberSelectionEvent = z.infer<typeof ReactFiberSelectionEventSchema>;

const THREE_JS_SIGNAL_RE =
  /(?:\bfrom\s+['"]three(?:\/[^'"]*)?['"]|\bimport\s+[^;\n]*\bthree\b|\bTHREE\.|@react-three\/fiber\b|@react-three\/drei\b|\b(?:WebGLRenderer|ShaderMaterial|MeshStandardMaterial|PerspectiveCamera|OrbitControls)\b)/i;
const WEBGL_SHADER_SIGNAL_RE =
  /(?:\bgetContext\s*\(\s*['"]webgl2?['"]|\bgl_FragColor\b|\bgl_Position\b|\bprecision\s+(?:highp|mediump|lowp)\s+float\b|\bWebGL2?RenderingContext\b|#version\s+300\s+es\b)/i;
const ESM_MODULE_SIGNAL_RE = /<script\b[^>]*type\s*=\s*["'](?:module|importmap)["']/i;
const COWOK_3D_FX_SIGNAL_RE =
  /\b(?:data-cowok-motion\s*=\s*["'](?:ascii-glyph-matrix|depth-relight-cursor|aurora-silk-mesh|nebula-domain-warp|thermal-iridescent-field|chromatic-caustics-glass|anisotropic-brushed-foil|sdf-metaball-telemetry|kinetic-torus-wireframe|faceted-prism-orbit|shader-[a-z0-9-]+|three-[a-z0-9-]+)["']|data-cowok-3d\s*=\s*["'](?:1|true)["'])/i;
const GPU_3D_RUNTIME_SIGNAL_RE = /(?:\bnavigator\.gpu\b|\bBABYLON\.|@splinetool\b|\bregl\s*\()/i;
const ASSET_3D_FILE_RE = /\.(?:glb|gltf|glsl|vert|frag|wgsl)$/i;

/**
 * Pure deterministic client-side 3D/WebGL signal detector matching backend `detect-3d`
 * so the Canvas toolbar updates immediately on `srcDoc` changes with zero extra latency.
 */
export function detect3dSignalsFromHtml(html: string, files: readonly string[] = []): Detect3dResponse {
  const signals: string[] = [];
  if (html) {
    if (THREE_JS_SIGNAL_RE.test(html)) signals.push("threejs");
    if (WEBGL_SHADER_SIGNAL_RE.test(html)) signals.push("webgl");
    if (ESM_MODULE_SIGNAL_RE.test(html)) signals.push("esm-module");
    if (COWOK_3D_FX_SIGNAL_RE.test(html)) signals.push("cowok-3d-fx");
    if (GPU_3D_RUNTIME_SIGNAL_RE.test(html)) signals.push("gpu-3d-runtime");
  }
  if (files.some((f) => ASSET_3D_FILE_RE.test(f.trim()))) {
    signals.push("3d-asset-file");
  }
  const has3dFx = signals.length > 0;
  const requiresLocalHttp =
    signals.includes("esm-module") ||
    signals.includes("threejs") ||
    signals.includes("3d-asset-file") ||
    signals.includes("gpu-3d-runtime");
  const modeHint: Detect3dResponse["modeHint"] = !has3dFx
    ? "inline-2d"
    : requiresLocalHttp
      ? "3d-http-preview"
      : "webgl-inline";
  return { has3dFx, requiresLocalHttp, signals, modeHint };
}

const WEBGL_SHADER_FX_IDS: ReadonlySet<string> = new Set([
  "ascii-glyph-matrix",
  "depth-relight-cursor",
  "lens-refraction-card",
  "aurora-silk-mesh",
  "nebula-domain-warp",
  "thermal-iridescent-field",
  "chromatic-caustics-glass",
  "anisotropic-brushed-foil",
  "sdf-metaball-telemetry",
  "kinetic-torus-wireframe",
  "faceted-prism-orbit",
]);
const DEFAULT_SHADER_SPEED_MS = 480;
const DEFAULT_SHADER_K = 0.8;
const DEFAULT_SHADER_P1 = 100;
const DEFAULT_SHADER_P2 = 0.3;
const DEFAULT_SHADER_P3 = 0.3;

export interface WebGlShaderUniformValues {
  k: number;
  p1: number;
  p2: number;
  p3?: number;
  speedMs: number;
}

export function readCatalogStringField(item: CatalogMaterialItem | undefined, key: string): string | undefined {
  if (!item) return undefined;
  const val = item.payload?.[key] ?? item.payloadJson?.[key];
  return typeof val === "string" && val.trim() ? val : undefined;
}

export function isWebGlShaderEffect(fxId: string, item?: CatalogMaterialItem): boolean {
  if (WEBGL_SHADER_FX_IDS.has(fxId) || /^(?:shader|webgl|three)-/.test(fxId)) return true;
  const engine = readCatalogStringField(item, "engine");
  if (engine === "webgl2" || engine === "webgl1" || engine === "three-tsl") return true;
  return Boolean(readCatalogStringField(item, "glslFragment"));
}

export function resolveWebGlUniforms(
  entry: FxStackEntry | undefined,
  item: CatalogMaterialItem | undefined,
  speedMs = DEFAULT_SHADER_SPEED_MS
): WebGlShaderUniformValues {
  const specs = entry
    ? (item?.paramSpecs?.length ? item.paramSpecs : resolveDefaultParamSpecsForFx(entry.fxId, entry.channel))
    : [];
  const getVal = (key: string, fallback: number) => {
    const ov = entry?.over?.[key];
    if (typeof ov === "number" && Number.isFinite(ov)) return ov;
    const spec = specs.find((s) => s.key === key);
    return spec ? spec.default : fallback;
  };
  const p3Spec = specs.find((s) => s.key === "p3");
  const hasP3 = Boolean(p3Spec) || (typeof entry?.over?.p3 === "number" && Number.isFinite(entry.over.p3));
  return {
    k: getVal("k", DEFAULT_SHADER_K),
    p1: getVal("p1", DEFAULT_SHADER_P1),
    p2: getVal("p2", DEFAULT_SHADER_P2),
    ...(hasP3 ? { p3: getVal("p3", DEFAULT_SHADER_P3) } : {}),
    speedMs,
  };
}
