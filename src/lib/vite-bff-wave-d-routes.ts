// @story 07.2, 10.3, 13.1, 14.3, 15.2
// @implements Wave D BFF Route Subtable (Split Export, Design Tournament, Release Certification & Distribution Ops)
import { guardedRoute } from "./api-guard";
import { forwardToDaemonFlow } from "./daemon-client";
import { safeEncodeSegment, type RouteEntry, type RouteFn } from "./vite-bff-flow-routes";

const HTTP_BAD_REQUEST = 400;
const MAX_QA_OVERRIDE_HEADER_LEN = 256;
const SAFE_HEADER_VALUE_RE = /^[^\r\n\0]+$/;
const READ_ROLES = ["viewer", "editor", "admin"];
const MUTATION_ROLES = ["editor", "admin"];

const noParams = (): Record<string, string> => ({});

interface WaveDRouteOptions {
  forwardAdminHeaders?: boolean;
  requireHumanAction?: boolean;
  allowPptxQaOverride?: boolean;
  allowRawMultipart?: boolean;
}

function extractAdminAuthHeaders(
  headers: Headers,
  allowPptxQaOverride = false
): Record<string, string> {
  const extra: Record<string, string> = {};
  const auth = headers.get("authorization");
  if (auth) extra.Authorization = auth;
  const adminSess = headers.get("x-admin-session");
  if (adminSess) extra["X-Admin-Session"] = adminSess;
  if (allowPptxQaOverride) {
    const qaOverride = headers.get("x-cowok-pptx-qa-override")?.trim();
    if (
      qaOverride &&
      qaOverride.length <= MAX_QA_OVERRIDE_HEADER_LEN &&
      SAFE_HEADER_VALUE_RE.test(qaOverride)
    ) {
      extra["x-cowok-pptx-qa-override"] = qaOverride;
    }
  }
  return extra;
}

function normalizeRouteOptions(opts?: boolean | WaveDRouteOptions): WaveDRouteOptions {
  if (typeof opts === "boolean") return { forwardAdminHeaders: opts };
  return opts ?? {};
}

async function parseOptionalJsonBody(
  req: Request
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  if (req.method === "GET" || req.method === "HEAD") return { ok: true, body: undefined };
  const rawBody = await req.text();
  if (!rawBody || rawBody.trim().length === 0) return { ok: true, body: undefined };
  try {
    return { ok: true, body: JSON.parse(rawBody) };
  } catch {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({ code: "INVALID_JSON", error: "INVALID_JSON", message: "Malformed JSON request body" }),
        { status: HTTP_BAD_REQUEST, headers: { "Content-Type": "application/json" } }
      ),
    };
  }
}

type WaveDPayloadResult =
  | { ok: true; body?: unknown; rawBodyBytes?: Uint8Array; contentType?: string }
  | { ok: false; response: Response };

async function readWaveDRequestPayload(
  req: Request,
  allowRawMultipart: boolean,
  isReadMethod: boolean
): Promise<WaveDPayloadResult> {
  const reqContentType = req.headers.get("content-type") || "";
  const isMultipart =
    allowRawMultipart &&
    !isReadMethod &&
    reqContentType.toLowerCase().startsWith("multipart/form-data");
  if (isMultipart) {
    return { ok: true, rawBodyBytes: new Uint8Array(await req.arrayBuffer()), contentType: reqContentType };
  }
  const parsed = await parseOptionalJsonBody(req);
  if (!parsed.ok) return parsed;
  return { ok: true, body: parsed.body };
}

function forwardWaveD(method: string, daemonPath: string, opts?: boolean | WaveDRouteOptions): RouteFn {
  const {
    forwardAdminHeaders = false,
    requireHumanAction = false,
    allowPptxQaOverride = false,
    allowRawMultipart = false,
  } = normalizeRouteOptions(opts);
  const isReadMethod = method === "GET" || method === "HEAD";
  return guardedRoute(
    async (req, ctx) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const payload = await readWaveDRequestPayload(req, allowRawMultipart, isReadMethod);
      if (!payload.ok) return payload.response;
      return forwardToDaemonFlow({
        method: req.method,
        daemonPath,
        rawQuery: url.search.replace(/^\?/, ""),
        body: payload.body,
        rawBodyBytes: payload.rawBodyBytes,
        contentType: payload.contentType,
        inboundHeaders: req.headers,
        extraHeaders: forwardAdminHeaders ? extractAdminAuthHeaders(req.headers, allowPptxQaOverride) : undefined,
        principal: {
          tenantId: ctx.tenantId || "local-default",
          userId: ctx.userId || "local-operator",
          role: ctx.role || "editor",
        },
        correlationId: ctx.correlationId,
        bffSessionToken: ctx.bffSessionToken,
        isHumanWorkbench: ctx.isHumanWorkbench,
        humanSessionToken: ctx.humanSessionToken,
        signal: req.signal,
      });
    },
    { authMode: "strict-loopback", roles: isReadMethod ? READ_ROLES : MUTATION_ROLES, requireHumanAction }
  );
}

function entry(
  method: string,
  pattern: RegExp,
  daemonPath: string,
  opts?: boolean | WaveDRouteOptions
): RouteEntry {
  return {
    method,
    pattern,
    extractParams: noParams,
    resolveHandler: () => forwardWaveD(method, daemonPath, opts),
  };
}

function entryDynamic(
  method: string,
  pattern: RegExp,
  buildDaemonPath: (match: RegExpExecArray) => string,
  opts?: boolean | WaveDRouteOptions
): RouteEntry {
  return {
    method,
    pattern,
    extractParams: noParams,
    resolveHandler: (match) => forwardWaveD(method, buildDaemonPath(match), opts),
  };
}

export const WAVE_D_ROUTES: RouteEntry[] = [
  // Story 07.2 — Split Export & Packaging Engine
  entry("POST", /^\/api\/export\/html-bundle$/, "/api/v1/export/html-bundle"),
  entry("POST", /^\/api\/export\/vector-pdf$/, "/api/v1/export/vector-pdf"),
  entry("POST", /^\/api\/export\/pptx$/, "/api/v1/export/pptx", {
    forwardAdminHeaders: true,
    allowPptxQaOverride: true,
  }),
  entry("POST", /^\/api\/export\/developer-handoff$/, "/api/v1/export/developer-handoff"),
  entry("GET", /^\/api\/export\/history$/, "/api/v1/export/history"),

  // Story 15.2 — Verified Multi-Tool Design Export (Figma Scene v2, Canva-Ready Tier 1, Canva Connect Push Tier 2)
  entry("POST", /^\/api\/export\/figma-scene$/, "/api/v1/export/figma-scene"),
  entry("POST", /^\/api\/export\/canva-ready$/, "/api/v1/export/canva-ready"),
  entryDynamic(
    "GET",
    /^\/api\/export\/canva-ready\/([^/]+)\/download$/,
    (m) => `/api/v1/export/canva-ready/${safeEncodeSegment(m[1])}/download`
  ),
  entry("POST", /^\/api\/connectors\/canva\/import$/, "/api/v1/connectors/canva/import", {
    requireHumanAction: true,
  }),
  entryDynamic(
    "GET",
    /^\/api\/connectors\/canva\/jobs\/([^/]+)$/,
    (m) => `/api/v1/connectors/canva/jobs/${safeEncodeSegment(m[1])}`
  ),
  entry("POST", /^\/api\/connectors\/canva\/oauth\/start$/, "/api/v1/connectors/canva/oauth/start", {
    requireHumanAction: true,
  }),
  entry(
    "POST",
    /^\/api\/connectors\/canva\/oauth\/exchange$/,
    "/api/v1/connectors/canva/oauth/exchange",
    { requireHumanAction: true }
  ),

  // Story 10.3 — Anti-Slop Design Tournament, /crystallize & advisor 6-Step Loop
  entry("POST", /^\/api\/tournament\/start$/, "/api/v1/tournament/start"),
  entry("POST", /^\/api\/tournament\/select$/, "/api/v1/tournament/select"),
  entry("GET", /^\/api\/tournament\/runs$/, "/api/v1/tournament/runs"),
  entryDynamic(
    "GET",
    /^\/api\/tournament\/runs\/([A-Za-z0-9_-]{1,128})$/,
    (m) => `/api/v1/tournament/runs/${safeEncodeSegment(m[1])}`
  ),
  entry("POST", /^\/api\/crystallize$/, "/api/v1/crystallize"),
  entry("POST", /^\/api\/advisor\/evolve$/, "/api/v1/advisor/evolve"),

  // Story 13.1 — Sealed Anti-Goodhart Benchmark & 25-Case M1..M5 Certification
  entry("POST", /^\/api\/eval\/run$/, "/api/v1/eval/run"),
  entry("POST", /^\/api\/(?:v1\/)?eval\/seal$/, "/api/v1/eval/seal"),
  entry("GET", /^\/api\/eval\/history$/, "/api/v1/eval/history"),

  // Story 14.3 — Distribution Ops, Plugin Catalog Lifecycle, A/B Experiments & Offline Licenses
  entry("GET", /^\/api\/distribution-ops\/releases\/rollout$/, "/v1/admin/releases/rollout", true),
  entry("POST", /^\/api\/distribution-ops\/releases\/rollout$/, "/v1/admin/releases/rollout", true),
  entry("GET", /^\/api\/distribution-ops\/releases\/latest$/, "/v1/releases/latest.json", true),
  entry("GET", /^\/api\/distribution-ops\/skills\/catalog$/, "/v1/admin/skills/catalog", true),
  entry("POST", /^\/api\/distribution-ops\/skills\/catalog$/, "/v1/admin/skills/catalog", true),
  entry("POST", /^\/api\/distribution-ops\/skills\/catalog\/bulk$/, "/v1/admin/skills/catalog/bulk", true),
  entry("GET", /^\/api\/distribution-ops\/skills\/catalog-manifest$/, "/v1/skills/catalog.json", true),
  entry("GET", /^\/api\/distribution-ops\/experiments$/, "/v1/admin/experiments", true),
  entry("POST", /^\/api\/distribution-ops\/experiments$/, "/v1/admin/experiments", true),
  entry("GET", /^\/api\/distribution-ops\/experiments-manifest$/, "/v1/experiments/config.json", true),
  entry("GET", /^\/api\/distribution-ops\/skills\/quarantine$/, "/v1/admin/skills/quarantine-global", true),
  entry("POST", /^\/api\/distribution-ops\/skills\/quarantine$/, "/v1/admin/skills/quarantine-global", true),
  entry("GET", /^\/api\/distribution-ops\/skills\/advisories-manifest$/, "/v1/skills/advisories.json", true),
  entry("GET", /^\/api\/distribution-ops\/licenses$/, "/v1/admin/licenses/issue", true),
  entry("POST", /^\/api\/distribution-ops\/licenses$/, "/v1/admin/licenses/issue", true),
  entry("GET", /^\/api\/distribution-ops\/audit-logs$/, "/v1/admin/distribution/audit-logs", true),
  entry("POST", /^\/api\/distribution-ops\/edge\/sync$/, "/v1/client/edge/sync", true),
  entry("POST", /^\/api\/distribution-ops\/federation\/cowok-org$/, "/v1/federation/cowok-org", true),

  // Story 16.3 — Deep Harness Observability, Active /learn & Sanitized Telemetry
  entry("GET", /^\/api\/telemetry\/harness-metrics$/, "/api/v1/telemetry/harness-metrics"),
  entry(
    "POST",
    /^\/api\/telemetry\/sanitized-ticket\/preview$/,
    "/api/v1/telemetry/sanitized-ticket/preview"
  ),
  entry(
    "POST",
    /^\/api\/telemetry\/sanitized-ticket\/submit$/,
    "/api/v1/telemetry/sanitized-ticket/submit"
  ),
  entry("POST", /^\/api\/learn\/propose-from-chat$/, "/api/v1/learn/propose-from-chat"),
  entry(
    "GET",
    /^\/api\/superadmin\/telemetry\/harness-diagnostics$/,
    "/api/v1/superadmin/telemetry/harness-diagnostics",
    true
  ),
  entry(
    "POST",
    /^\/api\/superadmin\/telemetry\/canary-experiments$/,
    "/api/v1/superadmin/telemetry/canary-experiments",
    true
  ),
  entry(
    "POST",
    /^\/api\/superadmin\/telemetry\/canary-experiments\/evaluate$/,
    "/api/v1/superadmin/telemetry/canary-experiments/evaluate",
    true
  ),

  // Story 16.4 — Craft Lesson & Reference Library
  entry("GET", /^\/api\/craft\/lessons$/, "/api/v1/craft/lessons"),
  entryDynamic(
    "GET",
    /^\/api\/craft\/lessons\/([^/]+)$/,
    (m) => `/api/v1/craft/lessons/${safeEncodeSegment(m[1])}`
  ),

  // Story 16.5 — SuperAdmin Executive Analytics & Activity Heartbeat (Zero-PII)
  entry("POST", /^\/api\/telemetry\/activity-heartbeat$/, "/api/v1/telemetry/activity-heartbeat"),
  entry(
    "GET",
    /^\/api\/superadmin\/analytics\/executive$/,
    "/api/v1/superadmin/analytics/executive",
    true
  ),

  // Story 17.1 — 4-Gate Plugin RBAC Effective State & Policy
  entry("GET", /^\/api\/(?:v1\/)?plugins\/effective-state$/, "/api/v1/plugins/effective-state"),
  entry("PUT", /^\/api\/(?:v1\/)?plugins\/rbac-policy$/, "/api/v1/plugins/rbac-policy", {
    requireHumanAction: true,
  }),

  // Story 17.2 — 4-Scope Material Vault, Tabular Intake, Quick Variations & Selective Project Sync
  entry("GET", /^\/api\/(?:v1\/)?materials\/catalog$/, "/api/v1/materials/catalog"),
  entry("POST", /^\/api\/(?:v1\/)?materials\/project$/, "/api/v1/materials/project"),
  entry("POST", /^\/api\/(?:v1\/)?materials\/user-global$/, "/api/v1/materials/user-global"),
  entry("POST", /^\/api\/(?:v1\/)?materials\/tabular-intake$/, "/api/v1/materials/tabular-intake", {
    allowRawMultipart: true,
  }),
  entry("POST", /^\/api\/(?:v1\/)?variations\/component$/, "/api/v1/variations/component"),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/specs\/preview-sync$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/specs/preview-sync`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/specs\/execute-sync$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/specs/execute-sync`
  ),

  // Story 17.4 — Deterministic Motion Compiler
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/motion\/compile$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/motion/compile`
  ),

  // Story 17.3 — Brand Binary Ingest, Project Input Uploads & Vault CRUD, Spec-Compiled Constraints (R31..R36) & Design Waivers
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/inputs$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/inputs`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/inputs\/import-folder$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/inputs/import-folder`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/inputs\/upload$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/inputs/upload`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/inputs\/([^/]+)$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/inputs/${safeEncodeSegment(m[2])}`
  ),
  entryDynamic(
    "DELETE",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/inputs\/([^/]+)$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/inputs/${safeEncodeSegment(m[2])}`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/assets\/ingest$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/assets/ingest`,
    { allowRawMultipart: true }
  ),
  entry(
    "POST",
    /^\/api\/(?:v1\/)?constraints\/compile-from-spec$/,
    "/api/v1/constraints/compile-from-spec"
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/waivers$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/waivers`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/waivers$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/waivers`
  ),

  // Story 17.8 — Conditional Live 3D Proxy, Detection & Verification
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/screens\/([^/]+)\/detect-3d$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/screens/${safeEncodeSegment(m[2])}/detect-3d`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/screens\/([^/]+)\/live-preview\/start$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/screens/${safeEncodeSegment(m[2])}/live-preview/start`
  ),
  entryDynamic(
    "DELETE",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/screens\/([^/]+)\/live-preview\/stop$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/screens/${safeEncodeSegment(m[2])}/live-preview/stop`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/screens\/([^/]+)\/verify-live$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/screens/${safeEncodeSegment(m[2])}/verify-live`
  ),

  // Story 17.9 — 2-Tier Deliverable Capsules, .docx Intake & 3-Tier Pattern Library
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/deliverables$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/deliverables`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/lifecycle-status$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/lifecycle-status`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/deliverables$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/deliverables`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/deliverables\/([^/]+)\/specs\/([^/]+)$/,
    (m) =>
      `/api/v1/projects/${safeEncodeSegment(m[1])}/deliverables/${safeEncodeSegment(m[2])}/specs/${safeEncodeSegment(m[3])}`
  ),
  entryDynamic(
    "PUT",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/deliverables\/([^/]+)\/specs\/([^/]+)$/,
    (m) =>
      `/api/v1/projects/${safeEncodeSegment(m[1])}/deliverables/${safeEncodeSegment(m[2])}/specs/${safeEncodeSegment(m[3])}`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/deliverables\/([^/]+)\/sync-blueprint$/,
    (m) =>
      `/api/v1/projects/${safeEncodeSegment(m[1])}/deliverables/${safeEncodeSegment(m[2])}/sync-blueprint`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/patterns$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/patterns`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/patterns\/collect$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/patterns/collect`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/patterns\/promote$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/patterns/promote`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/patterns\/demote$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/patterns/demote`
  ),
  entry(
    "POST",
    /^\/api\/(?:v1\/)?materials\/docx-intake$/,
    "/api/v1/materials/docx-intake"
  ),
  entry(
    "POST",
    /^\/api\/(?:v1\/)?flows\/detect-edge-cases$/,
    "/api/v1/flows/detect-edge-cases"
  ),
  entry(
    "POST",
    /^\/api\/(?:v1\/)?flows\/apply-edge-cases$/,
    "/api/v1/flows/apply-edge-cases"
  ),

  // Story 17.5 — Prep Lab Assets, Choreography Timeline & 5+3 <cowok-*> FX Export
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/prep-lab\/assets$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/prep-lab/assets`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/prep-lab\/assets$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/prep-lab/assets`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/prep-lab\/assets\/([^/]+)\/content$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/prep-lab/assets/${safeEncodeSegment(m[2])}/content`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/choreography\/timeline$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/choreography/timeline`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/choreography\/timeline$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/choreography/timeline`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/export\/fx-package$/,
    (m) => `/api/v1/projects/${safeEncodeSegment(m[1])}/export/fx-package`
  ),

  // Story 17.11 — Bundled awesome-design-md Catalog, DNA Audit & Project Application
  entry(
    "GET",
    /^\/api\/(?:v1\/)?design-systems$/,
    "/api/v1/design-systems"
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?design-systems\/([^/]+)$/,
    (m) => `/api/v1/design-systems/${safeEncodeSegment(m[1])}`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?projects\/([^/]+)\/design-systems\/([^/]+)\/apply$/,
    (m) =>
      `/api/v1/projects/${safeEncodeSegment(m[1])}/design-systems/${safeEncodeSegment(m[2])}/apply`
  ),
  entryDynamic(
    "POST",
    /^\/api\/(?:v1\/)?design-systems\/([^/]+)\/audit$/,
    (m) => `/api/v1/design-systems/${safeEncodeSegment(m[1])}/audit`
  ),

  // Story 18.4 — Tenant Advanced KV-Cache HUD, Cache-Miss Inspector & Counterfactual USD FinOps
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?harness\/session-metrics\/([^/]+)$/,
    (m) => `/api/v1/harness/session-metrics/${safeEncodeSegment(m[1])}`
  ),
  entryDynamic(
    "GET",
    /^\/api\/(?:v1\/)?harness\/cache-miss-inspector\/([^/]+)$/,
    (m) => `/api/v1/harness/cache-miss-inspector/${safeEncodeSegment(m[1])}`
  ),
  entry(
    "GET",
    /^\/api\/(?:v1\/)?harness\/finops-counterfactual$/,
    "/api/v1/harness/finops-counterfactual"
  ),
];
