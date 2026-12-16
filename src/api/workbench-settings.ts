// @story 04.2
import { z } from "zod";
import {
  AgentSettingDto,
  AgentSettingDtoSchema,
  CliDiagnosticItem,
  CliDiagnosticItemSchema,
  DeleteMcpServerResponseSchema,
  DeleteVaultKeyResponse,
  DeleteVaultKeyResponseSchema,
  DoctorScanResponse,
  DoctorScanResponseSchema,
  DoctorUsageResponse,
  DoctorUsageResponseSchema,
  ExecutionEventDto,
  ExecutionEventDtoSchema,
  McpServerDto,
  McpServerDtoSchema,
  PostJobEventInput,
  PostJobEventInputSchema,
  ProbeCliInputSchema,
  SkillPluginDto,
  SkillPluginDtoSchema,
  UpdateVaultKeyStatusInputSchema,
  UpsertAgentSettingInput,
  UpsertAgentSettingInputSchema,
  UpsertMcpServerInput,
  UpsertMcpServerInputSchema,
  UpsertVaultKeyInput,
  UpsertVaultKeyInputSchema,
  VaultConfigInput,
  VaultConfigInputSchema,
  VaultConfigResponse,
  VaultConfigResponseSchema,
  VaultKeyDto,
  VaultKeyDtoSchema,
  VerifyProviderKeyInput,
  VerifyProviderKeyInputSchema,
  VerifyProviderKeyResponse,
  VerifyProviderKeyResponseSchema,
} from "../lib/validations/workbench-settings";
import { HarnessDaemonTransport, readBootCapHeaders } from "./harness-daemon-transport";

export class WorkbenchSettingsClient extends HarnessDaemonTransport {
  listAgentSettings(): Promise<AgentSettingDto[]> {
    return this.request("/api/agent-settings", z.array(AgentSettingDtoSchema), { method: "GET" });
  }

  upsertAgentSetting(input: UpsertAgentSettingInput): Promise<AgentSettingDto> {
    const validated = UpsertAgentSettingInputSchema.parse(input);
    return this.request("/api/agent-settings", AgentSettingDtoSchema, {
      method: "PUT",
      body: JSON.stringify(validated),
    });
  }

  listMcpServers(): Promise<McpServerDto[]> {
    return this.request("/api/mcp-servers", z.array(McpServerDtoSchema), { method: "GET" });
  }

  upsertMcpServer(input: UpsertMcpServerInput): Promise<McpServerDto> {
    const validated = UpsertMcpServerInputSchema.parse(input);
    return this.request("/api/mcp-servers", McpServerDtoSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  deleteMcpServer(serverId: string): Promise<{ deleted: boolean; id: string }> {
    return this.request(
      `/api/mcp-servers/${encodeURIComponent(serverId)}`,
      DeleteMcpServerResponseSchema,
      { method: "DELETE" }
    );
  }

  scanDoctor(): Promise<DoctorScanResponse> {
    return this.request("/api/doctor", DoctorScanResponseSchema, { method: "GET" });
  }

  getDoctorCliMatrix(mode: "passive" | "active" = "passive"): Promise<DoctorScanResponse> {
    const qs = mode === "active" ? "?mode=active" : "";
    return this.request(`/api/doctor/cli-matrix${qs}`, DoctorScanResponseSchema, { method: "GET" });
  }

  probeCliTool(cliId: string): Promise<CliDiagnosticItem> {
    const validated = ProbeCliInputSchema.parse({ cliId });
    return this.request("/api/doctor/probe-cli", CliDiagnosticItemSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  probeCli(cliId: string): Promise<CliDiagnosticItem> {
    return this.probeCliTool(cliId);
  }

  getDoctorUsage(refresh = false): Promise<DoctorUsageResponse> {
    const qs = refresh ? "?refresh=1" : "";
    return this.request(`/api/doctor/usage${qs}`, DoctorUsageResponseSchema, { method: "GET" });
  }

  listPlugins(opts?: { enabled?: boolean }): Promise<SkillPluginDto[]> {
    const qs = opts?.enabled !== undefined ? `?enabled=${opts.enabled ? "true" : "false"}` : "";
    return this.request(`/api/plugins${qs}`, z.array(SkillPluginDtoSchema), { method: "GET" });
  }

  listVaultKeys(): Promise<VaultKeyDto[]> {
    return this.request("/api/vault/keys", z.array(VaultKeyDtoSchema), { method: "GET" });
  }

  upsertVaultKey(input: UpsertVaultKeyInput): Promise<VaultKeyDto> {
    const validated = UpsertVaultKeyInputSchema.parse(input);
    return this.request("/api/vault/keys", VaultKeyDtoSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  deleteVaultKey(keyId: string): Promise<DeleteVaultKeyResponse> {
    return this.request(
      `/api/vault/keys/${encodeURIComponent(keyId)}`,
      DeleteVaultKeyResponseSchema,
      { method: "DELETE" }
    );
  }

  setVaultKeyEnabled(keyId: string, enabled: boolean, opts?: { exclusive?: boolean }): Promise<VaultKeyDto> {
    const validated = UpdateVaultKeyStatusInputSchema.parse({
      enabled,
      ...(opts?.exclusive !== undefined ? { exclusive: opts.exclusive } : {}),
    });
    return this.request(
      `/api/vault/keys/${encodeURIComponent(keyId)}`,
      VaultKeyDtoSchema,
      {
        method: "PATCH",
        body: JSON.stringify(validated),
      }
    );
  }

  updateVaultConfig(input: VaultConfigInput): Promise<VaultConfigResponse> {
    const validated = VaultConfigInputSchema.parse(input);
    return this.request("/api/settings/vault", VaultConfigResponseSchema, {
      method: "PUT",
      body: JSON.stringify(validated),
    });
  }


  verifyProviderKey(input: VerifyProviderKeyInput): Promise<VerifyProviderKeyResponse> {
    const validated = VerifyProviderKeyInputSchema.parse(input);
    return this.request("/api/doctor/verify-key", VerifyProviderKeyResponseSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  postJobEvent(projectId: string, input: PostJobEventInput): Promise<ExecutionEventDto> {
    const validated = PostJobEventInputSchema.parse(input);
    return this.request(
      `/api/projects/${encodeURIComponent(projectId)}/flow/jobs/events`,
      ExecutionEventDtoSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
  }

  async streamJobEvents(
    projectId: string,
    opts: {
      jobId?: string;
      nodeId?: string;
      afterSeq?: number;
      signal?: AbortSignal;
      onEvents: (events: ExecutionEventDto[]) => void;
    }
  ): Promise<void> {
    const sessionToken = await bootstrapLocalEditorToken(opts.signal);
    const qs = buildJobStreamQuery(opts);
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/flow/jobs/stream?${qs.toString()}`,
      {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "X-Cowok-Session-Token": sessionToken,
        },
        signal: opts.signal,
      }
    );
    if (!res.ok || !res.body) {
      throw new Error(`SSE stream failed (${res.status})`);
    }
    await consumeExecutionSseBody(res.body, opts.onEvents);
  }
}

async function bootstrapLocalEditorToken(signal?: AbortSignal): Promise<string> {
  const sessRes = await fetch("/api/auth/local-session", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...readBootCapHeaders() },
    body: JSON.stringify({ role: "editor" }),
    signal,
  });
  if (!sessRes.ok) {
    throw new Error(`Session bootstrap failed (${sessRes.status})`);
  }
  const { sessionToken } = (await sessRes.json()) as { sessionToken: string };
  return sessionToken;
}

function buildJobStreamQuery(opts: {
  jobId?: string;
  nodeId?: string;
  afterSeq?: number;
}): URLSearchParams {
  const qs = new URLSearchParams();
  if (opts.jobId) qs.set("jobId", opts.jobId);
  if (opts.nodeId) qs.set("nodeId", opts.nodeId);
  if (opts.afterSeq !== undefined) qs.set("afterSeq", String(opts.afterSeq));
  return qs;
}

async function consumeExecutionSseBody(
  body: ReadableStream<Uint8Array>,
  onEvents: (events: ExecutionEventDto[]) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() || "";
      for (const frame of frames) {
        dispatchParsedSseFrame(frame, onEvents);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function dispatchParsedSseFrame(
  frame: string,
  onEvents: (events: ExecutionEventDto[]) => void
): void {
  const dataLine = frame
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trim())
    .join("\n");
  if (!dataLine) return;
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(dataLine);
  } catch {
    return;
  }
  const parsed = z.array(ExecutionEventDtoSchema).parse(rawJson);
  if (parsed.length > 0) onEvents(parsed);
}

export const apiWorkbenchSettings = new WorkbenchSettingsClient();
export const apiAgentSettings = apiWorkbenchSettings;
