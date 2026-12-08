// @story 17.2
// @implements AC-01, AC-03, AC-04, AC-05 (Typed Materials Vault, Tabular Intake, Quick Variations & Project Sync Domain SDK)
import { HarnessDaemonApiError, HarnessDaemonTransport } from "./harness-daemon-transport";
import {
  MaterialVaultSchemas,
  validatePreV42ParametricPayload,
  type ComponentArchetype,
  type ComponentVariationsRequest,
  type ComponentVariationsResponse,
  type EditPlaneSurface,
  type ExecuteProjectSyncRequest,
  type ExecuteProjectSyncResponse,
  type MaterialsCatalogResponse,
  type MotionCompileRequest,
  type MotionCompileResponse,
  type PreviewProjectSyncRequest,
  type PreviewProjectSyncResponse,
  type SaveMaterialResponse,
  type SaveProjectMaterialRequest,
  type SaveUserGlobalMaterialRequest,
  type TabularIntakeRequest,
  type TabularIntakeResponse,
  type TabularSheetMeta,
} from "../lib/validations/material-vault";

const {
  ComponentVariationsRequestSchema,
  ComponentVariationsResponseSchema,
  ExecuteProjectSyncRequestSchema,
  ExecuteProjectSyncResponseSchema,
  MaterialsCatalogResponseSchema,
  MotionCompileRequestSchema,
  MotionCompileResponseSchema,
  PreviewProjectSyncRequestSchema,
  PreviewProjectSyncResponseSchema,
  SaveMaterialResponseSchema,
  SaveProjectMaterialRequestSchema,
  SaveUserGlobalMaterialRequestSchema,
  TabularIntakeRequestSchema,
  TabularIntakeResponseSchema,
} = MaterialVaultSchemas;

const STRUCTURED_INTAKE_STATUSES = new Set([401, 403, 413, 422]);
const BASE64_DATA_URI_RE = /^data:[^;]*;base64,/i;

function stripBase64DataUrlPrefix(raw: string): string {
  return raw.trim().replace(BASE64_DATA_URI_RE, "");
}

function buildRustTabularIntakeWireBody(input: TabularIntakeRequest): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    sourceKind: input.sourceKind,
    localOnly: Boolean(input.localOnly),
  };
  if (input.sourceKind === "inline_tsv_csv") wire.inlineText = input.payload;
  else if (input.sourceKind === "xlsx_bytes") wire.xlsxBase64 = stripBase64DataUrlPrefix(input.payload);
  else if (input.sourceKind === "pdf_bytes") wire.pdfBase64 = stripBase64DataUrlPrefix(input.payload);
  else if (input.sourceKind === "gsheet_url") wire.gsheetUrl = input.payload.trim();
  if (input.title) wire.title = input.title;
  if (input.selectedSheet) wire.selectedSheet = input.selectedSheet;
  if (input.targetKind) wire.targetKind = input.targetKind;
  if (input.pivotSpec) wire.pivotSpec = input.pivotSpec;
  return wire;
}

function parseTabularErrorEnvelope(rawText: string, status: number): TabularIntakeResponse {
  let errorCode = "HTTP_ERROR";
  let message = `Request failed with HTTP ${status}`;
  let sheets: TabularSheetMeta[] | undefined;
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { code?: string; message?: string; details?: { sheets?: TabularSheetMeta[] } };
      code?: string;
      message?: string;
    };
    const errObj = parsed.error;
    errorCode = errObj?.code || parsed.code || errorCode;
    message = errObj?.message || parsed.message || message;
    if (Array.isArray(errObj?.details?.sheets)) sheets = errObj.details.sheets;
  } catch {
    // Keep status fallback when error response is non-JSON
  }
  return TabularIntakeResponseSchema.parse({
    ok: false,
    errorCode,
    message,
    ...(sheets ? { sheets, data: { sheets, isRawTransactional: false, warnings: [] } } : {}),
  });
}

export class MaterialsClient extends HarnessDaemonTransport {
  async getMaterialsCatalog(opts?: {
    projectId?: string;
    surface?: EditPlaneSurface;
    archetype?: ComponentArchetype;
  }): Promise<MaterialsCatalogResponse> {
    const params = new URLSearchParams();
    if (opts?.projectId?.trim()) params.set("projectId", opts.projectId.trim());
    if (opts?.surface) params.set("surface", opts.surface);
    if (opts?.archetype) params.set("archetype", opts.archetype);
    const qs = params.toString();
    const target = qs ? `/api/v1/materials/catalog?${qs}` : "/api/v1/materials/catalog";
    const res = await this.request(target, MaterialsCatalogResponseSchema, { method: "GET" });
    return MaterialsCatalogResponseSchema.parse(res);
  }

  async saveProjectMaterial(input: SaveProjectMaterialRequest): Promise<SaveMaterialResponse> {
    const validated = SaveProjectMaterialRequestSchema.parse(input);
    const payloadObj = validated.payload ?? validated.payloadJson ?? {};
    const paramGuard = validatePreV42ParametricPayload(payloadObj);
    if (!paramGuard.ok) {
      throw new HarnessDaemonApiError(422, paramGuard.errorCode, paramGuard.message);
    }
    const wireBody = {
      projectId: validated.projectId,
      slug: validated.slug,
      title: validated.title,
      plainDescription: validated.plainDescription || validated.title,
      promptTerm: validated.promptTerm,
      materialKind: validated.materialKind,
      fxChannel: validated.fxChannel,
      allowedContexts: validated.allowedContexts,
      payload: payloadObj,
      ...(validated.sourceFfId ? { sourceFfId: validated.sourceFfId } : {}),
    };
    const res = await this.request("/api/v1/materials/project", SaveMaterialResponseSchema, {
      method: "POST",
      body: JSON.stringify(wireBody),
    });
    return SaveMaterialResponseSchema.parse(res);
  }

  async saveUserGlobalMaterial(input: SaveUserGlobalMaterialRequest): Promise<SaveMaterialResponse> {
    const validated = SaveUserGlobalMaterialRequestSchema.parse(input);
    const payloadObj = validated.payload ?? validated.payloadJson ?? {};
    const paramGuard = validatePreV42ParametricPayload(payloadObj);
    if (!paramGuard.ok) {
      throw new HarnessDaemonApiError(422, paramGuard.errorCode, paramGuard.message);
    }
    const wireBody = {
      slug: validated.slug,
      title: validated.title,
      plainDescription: validated.plainDescription || validated.title,
      promptTerm: validated.promptTerm,
      materialKind: validated.materialKind,
      fxChannel: validated.fxChannel,
      allowedContexts: validated.allowedContexts,
      payload: payloadObj,
      ...(validated.sourceProjectId ? { sourceProjectId: validated.sourceProjectId } : {}),
    };
    const res = await this.request("/api/v1/materials/user-global", SaveMaterialResponseSchema, {
      method: "POST",
      body: JSON.stringify(wireBody),
    });
    return SaveMaterialResponseSchema.parse(res);
  }

  async submitTabularIntake(input: TabularIntakeRequest): Promise<TabularIntakeResponse> {
    const validated = TabularIntakeRequestSchema.parse(input);
    const wireBody = buildRustTabularIntakeWireBody(validated);
    try {
      const res = await this.fetchAuthedResponse("/api/v1/materials/tabular-intake", {
        method: "POST",
        body: JSON.stringify(wireBody),
      });
      const rawText = await res.text();
      if (!res.ok) {
        if (STRUCTURED_INTAKE_STATUSES.has(res.status)) {
          return parseTabularErrorEnvelope(rawText, res.status);
        }
        throw new HarnessDaemonApiError(res.status, "HTTP_ERROR", rawText || `Request failed with HTTP ${res.status}`);
      }
      return TabularIntakeResponseSchema.parse(JSON.parse(rawText));
    } catch (err) {
      if (err instanceof HarnessDaemonApiError && STRUCTURED_INTAKE_STATUSES.has(err.status)) {
        return TabularIntakeResponseSchema.parse({ ok: false, errorCode: err.code, message: err.message });
      }
      throw err;
    }
  }

  async generateComponentVariations(input: ComponentVariationsRequest): Promise<ComponentVariationsResponse> {
    const validated = ComponentVariationsRequestSchema.parse(input);
    const res = await this.request("/api/v1/variations/component", ComponentVariationsResponseSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return ComponentVariationsResponseSchema.parse(res);
  }

  async previewProjectSync(
    projectId: string,
    input: PreviewProjectSyncRequest
  ): Promise<PreviewProjectSyncResponse> {
    const validated = PreviewProjectSyncRequestSchema.parse(input);
    const { projectId: _omitProjectId, ...wireBody } = validated;
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/specs/preview-sync`;
    const res = await this.request(path, PreviewProjectSyncResponseSchema, {
      method: "POST",
      body: JSON.stringify(wireBody),
    });
    return PreviewProjectSyncResponseSchema.parse(res);
  }

  async executeProjectSync(
    projectId: string,
    input: ExecuteProjectSyncRequest
  ): Promise<ExecuteProjectSyncResponse> {
    const validated = ExecuteProjectSyncRequestSchema.parse(input);
    const { projectId: _omitProjectId, ...rest } = validated;
    const wireBody = { ...rest, pendingChanges: validated.pendingChanges };
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/specs/execute-sync`;
    const res = await this.request(path, ExecuteProjectSyncResponseSchema, {
      method: "POST",
      body: JSON.stringify(wireBody),
    });
    return ExecuteProjectSyncResponseSchema.parse(res);
  }

  async compileProjectMotion(
    projectId: string,
    input: MotionCompileRequest
  ): Promise<MotionCompileResponse> {
    const validated = MotionCompileRequestSchema.parse(input);
    const { projectId: _omitProjectId, ...wireBody } = validated;
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/motion/compile`;
    const res = await this.request(path, MotionCompileResponseSchema, {
      method: "POST",
      body: JSON.stringify(wireBody),
    });
    return MotionCompileResponseSchema.parse(res);
  }
}

export const apiMaterials = new MaterialsClient();
