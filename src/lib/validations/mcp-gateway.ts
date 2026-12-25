// @story 11.2
// @implements AC-01, AC-03, AC-04 (Boundary Zod Contracts for Bidirectional Open MCP Server, Host Installer, Tool Toggle & Live Activity Audit)
import { z } from "zod";

const MAX_TOOL_NAME_LEN = 128;
const MAX_PATH_LEN = 1024;
const MAX_ID_LEN = 128;
const MAX_METHOD_LEN = 128;
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

const JsonValueSchema: z.ZodType<JsonValue, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ])
);

export const McpPermissionTierSchema = z.enum([
  "READ_ONLY",
  "INSPECT",
  "REVISE_PROPOSE",
  "HUMAN_ONLY",
]);
export type McpPermissionTier = z.infer<typeof McpPermissionTierSchema>;

export const McpHostIdSchema = z.enum([
  "cowok_ai",
  "antigravity",
  "claude_code",
  "claude_desktop",
  "codex",
  "cursor",
  "windsurf",
  "opencode",
  "vscode",
]);
export type McpHostId = z.infer<typeof McpHostIdSchema>;

export const McpActivityStatusSchema = z.enum([
  "OK",
  "SELF_HEALING_ERROR",
  "DENIED_HUMAN_ONLY",
  "VALIDATION_ERROR",
]);
export type McpActivityStatus = z.infer<typeof McpActivityStatusSchema>;

export const McpToolPolicyDtoSchema = z.object({
  toolName: z.string().min(1).max(MAX_TOOL_NAME_LEN),
  permissionTier: McpPermissionTierSchema,
  enabled: z.boolean(),
  mcpCallable: z.boolean(),
  description: z.string(),
  lockedHumanOnly: z.boolean(),
  updatedAt: z.number().int(),
});
export type McpToolPolicyDto = z.infer<typeof McpToolPolicyDtoSchema>;

export const McpExternalActivityDtoSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable(),
  actorKind: z.enum(["MCP_CLIENT", "HUMAN_WORKBENCH_SESSION"]),
  hostClient: z.string(),
  methodName: z.string(),
  toolName: z.string().nullable(),
  permissionTier: z.string(),
  status: McpActivityStatusSchema,
  jsonrpcCode: z.number().int().nullable(),
  latencyMs: z.number().int().min(0),
  idempotencyKey: z.string().nullable(),
  summary: z.string(),
  createdAt: z.number().int(),
});
export type McpExternalActivityDto = z.infer<typeof McpExternalActivityDtoSchema>;

export const McpHostBackupDtoSchema = z.object({
  id: z.string().min(1),
  hostId: z.string().min(1),
  configPath: z.string().min(1),
  backupPath: z.string().min(1),
  beforeSha256: z.string().min(1),
  afterSha256: z.string().min(1),
  rolledBack: z.boolean(),
  createdAt: z.number().int(),
});
export type McpHostBackupDto = z.infer<typeof McpHostBackupDtoSchema>;

export const McpHostHealthStatusSchema = z.enum([
  "healthy",
  "broken_binary",
  "malformed",
  "not_installed",
]);
export type McpHostHealthStatus = z.infer<typeof McpHostHealthStatusSchema>;

export const McpHostStatusDtoSchema = z.object({
  hostId: McpHostIdSchema,
  displayName: z.string().min(1),
  configFormat: z.enum(["json", "toml"]),
  defaultRelativePath: z.string().min(1),
  detected: z.boolean(),
  installed: z.boolean(),
  latestBackupId: z.string().nullable(),
  latestAfterSha256: z.string().nullable(),
  lastInstalledAt: z.number().int().nullable(),
  healthStatus: McpHostHealthStatusSchema.optional(),
  configuredCommand: z.string().nullable().optional(),
  healthDetail: z.string().nullable().optional(),
  configSnippet: z.string().nullable().optional(),
  cliCommand: z.string().nullable().optional(),
});
export type McpHostStatusDto = z.infer<typeof McpHostStatusDtoSchema>;

export const McpHostVerifyDataSchema = z.object({
  ok: z.boolean(),
  binaryPath: z.string().nullable(),
  protocolVersion: z.string().nullable(),
  supportedProtocolVersions: z.array(z.string()),
  latencyMs: z.number().int().min(0),
  error: z.string().nullable(),
});
export type McpHostVerifyData = z.infer<typeof McpHostVerifyDataSchema>;

export const McpHostVerifyResponseSchema = z.object({
  ok: z.literal(true),
  data: McpHostVerifyDataSchema,
  requestId: z.string().min(1),
});
export type McpHostVerifyResponse = z.infer<typeof McpHostVerifyResponseSchema>;

export const McpExternalActivityQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
    hostClient: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    status: McpActivityStatusSchema.optional(),
  })
  .strict();
export type McpExternalActivityQuery = z.infer<typeof McpExternalActivityQuerySchema>;

export const McpExternalActivityDataSchema = z.object({
  policies: z.array(McpToolPolicyDtoSchema),
  activities: z.array(McpExternalActivityDtoSchema),
  hosts: z.array(McpHostStatusDtoSchema),
  backups: z.array(McpHostBackupDtoSchema),
  serverUrl: z.string().min(1),
  generatedAt: z.string().min(1),
});
export type McpExternalActivityData = z.infer<typeof McpExternalActivityDataSchema>;

export const McpExternalActivityResponseSchema = z.object({
  ok: z.literal(true),
  data: McpExternalActivityDataSchema,
  requestId: z.string().min(1),
});
export type McpExternalActivityResponse = z.infer<typeof McpExternalActivityResponseSchema>;

export const McpHostInstallRequestSchema = z
  .object({
    hostId: McpHostIdSchema,
    action: z.enum(["install", "rollback"]).default("install"),
    backupId: z.string().trim().min(1).max(MAX_ID_LEN).optional(),
    configPathOverride: z.string().trim().min(1).max(MAX_PATH_LEN).optional(),
    pinWorkspace: z.boolean().optional(),
  })
  .strict();
export type McpHostInstallRequest = z.infer<typeof McpHostInstallRequestSchema>;

export const McpHostInstallDataSchema = z.object({
  action: z.enum(["install", "rollback"]),
  hostId: McpHostIdSchema,
  displayName: z.string().min(1),
  configPath: z.string().min(1),
  backupId: z.string().min(1),
  backupPath: z.string().min(1),
  beforeSha256: z.string().min(1),
  afterSha256: z.string().min(1),
  rolledBack: z.boolean(),
  timestamp: z.number().int(),
});
export type McpHostInstallData = z.infer<typeof McpHostInstallDataSchema>;

export const McpHostInstallResponseSchema = z.object({
  ok: z.literal(true),
  data: McpHostInstallDataSchema,
  requestId: z.string().min(1),
});
export type McpHostInstallResponse = z.infer<typeof McpHostInstallResponseSchema>;

export const McpToolToggleRequestSchema = z
  .object({
    toolName: z.string().trim().min(1).max(MAX_TOOL_NAME_LEN),
    enabled: z.boolean().optional(),
    mcpCallable: z.boolean().optional(),
  })
  .strict();
export type McpToolToggleRequest = z.infer<typeof McpToolToggleRequestSchema>;

export const McpToolToggleResponseSchema = z.object({
  ok: z.literal(true),
  data: McpToolPolicyDtoSchema,
  requestId: z.string().min(1),
});
export type McpToolToggleResponse = z.infer<typeof McpToolToggleResponseSchema>;

export const McpJsonRpcRequestSchema = z
  .object({
    jsonrpc: z.literal("2.0"),
    id: z.union([z.string(), z.number(), z.null()]).optional(),
    method: z.string().trim().min(1).max(MAX_METHOD_LEN),
    params: z.record(z.string(), JsonValueSchema).optional(),
  })
  .strict();
export type McpJsonRpcRequest = z.input<typeof McpJsonRpcRequestSchema>;

export const McpJsonRpcErrorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});

export const McpJsonRpcResponseSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]),
  result: z.unknown().optional(),
  error: McpJsonRpcErrorSchema.optional(),
});
export type McpJsonRpcResponse = z.infer<typeof McpJsonRpcResponseSchema>;

export const McpGatewayErrorResponseSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    field: z.string().optional(),
    requestId: z.string().optional(),
    details: z.unknown().optional(),
  }),
});
export type McpGatewayErrorResponse = z.infer<typeof McpGatewayErrorResponseSchema>;

// @story 19.4 Outbound External MCP Client & Headless Visual Verify Contracts
const MAX_SERVER_ID_LEN = 64;
const MAX_EXTERNAL_TIMEOUT_MS = 30_000;
const MIN_EXTERNAL_TIMEOUT_MS = 100;
const DEFAULT_EXTERNAL_TIMEOUT_MS = 12_000;
const SERVER_ID_RE = /^[a-z0-9_-]+$/;
const ENV_VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const ExternalMcpTransportSchema = z.enum(["stdio", "https"]);
export type ExternalMcpTransport = z.infer<typeof ExternalMcpTransportSchema>;

export function isValidRemoteHttpsMcpUrl(raw: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: "Remote MCP server URL must not be empty." };
  }
  if (/[\s\\\u0000-\u001f]/.test(trimmed)) {
    return { ok: false, reason: "Remote MCP URL must not contain whitespace or control characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Remote MCP URL is not a valid URL." };
  }
  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: `Remote MCP servers must use https:// (got ${parsed.protocol}).`,
    };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      reason: "Remote MCP URLs must not contain embedded credentials.",
    };
  }
  if (!parsed.hostname) {
    return { ok: false, reason: "Remote MCP URL is missing a host." };
  }
  return { ok: true };
}

export const ExternalMcpServerBindingSchema = z
  .object({
    serverId: z.string().trim().min(1).max(MAX_SERVER_ID_LEN).regex(SERVER_ID_RE),
    displayName: z.string().trim().min(1).max(MAX_ID_LEN),
    transport: ExternalMcpTransportSchema,
    commandOrUrl: z.string().trim().min(1).max(MAX_PATH_LEN),
    args: z.array(z.string().max(MAX_PATH_LEN)).max(64).default([]),
    envAllowlist: z.array(z.string().regex(ENV_VAR_RE)).max(32).default([]),
    enabled: z.boolean().default(false),
    allowMutatingTools: z.boolean().default(false),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_EXTERNAL_TIMEOUT_MS)
      .max(MAX_EXTERNAL_TIMEOUT_MS)
      .default(DEFAULT_EXTERNAL_TIMEOUT_MS),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.transport === "https") {
      const check = isValidRemoteHttpsMcpUrl(val.commandOrUrl);
      if (!check.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["commandOrUrl"],
          message: check.reason,
        });
      }
    }
  });
export type ExternalMcpServerBinding = z.infer<typeof ExternalMcpServerBindingSchema>;

export const DiscoveredExternalToolSchema = z.object({
  serverId: z.string().min(1).max(MAX_SERVER_ID_LEN),
  name: z.string().min(1).max(MAX_TOOL_NAME_LEN),
  description: z.string().max(2048).default(""),
  inputSchema: z.unknown().default({}),
  permissionTier: McpPermissionTierSchema,
  isMutating: z.boolean(),
  poisoningStripped: z.boolean().default(false),
});
export type DiscoveredExternalTool = z.infer<typeof DiscoveredExternalToolSchema>;

export const VisualVerifyViewportReportSchema = z.object({
  viewport: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  scrollWidth: z.number().int().min(0),
  clientWidth: z.number().int().min(0),
  hasHorizontalOverflow: z.boolean(),
  consoleErrors: z.array(z.string()).default([]),
  screenshotCasSha256: z.string().nullable().optional(),
  screenshotBytesLen: z.number().int().min(0).nullable().optional(),
});
export type VisualVerifyViewportReport = z.infer<typeof VisualVerifyViewportReportSchema>;

export const VisualVerifyStatusSchema = z.enum([
  "PASS",
  "FAIL",
  "VISUAL_RUNTIME_UNAVAILABLE",
]);
export type VisualVerifyStatus = z.infer<typeof VisualVerifyStatusSchema>;

export const VisualVerifyReceiptSchema = z.object({
  status: VisualVerifyStatusSchema,
  runtimeAvailable: z.boolean(),
  browserBinary: z.string().nullable().optional(),
  fallbackTool: z.string().nullable().optional(),
  reasonCode: z.string().nullable().optional(),
  desktop: VisualVerifyViewportReportSchema.nullable().optional(),
  mobile: VisualVerifyViewportReportSchema.nullable().optional(),
  staticQcSummary: z.unknown().nullable().optional(),
});
export type VisualVerifyReceipt = z.infer<typeof VisualVerifyReceiptSchema>;

export const VisualVerifyStatusResponseSchema = z.object({
  ok: z.literal(true),
  data: VisualVerifyReceiptSchema,
  requestId: z.string().min(1),
});
export type VisualVerifyStatusResponse = z.infer<typeof VisualVerifyStatusResponseSchema>;
