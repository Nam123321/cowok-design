// @story 17.9
// @implements AC-01, AC-02, AC-03 (2-Tier Deliverable Capsules, Blueprint Sync, Pattern Library & .docx Intake SDK)
import { apiClient, type PresentationApiClientLike } from "./presentation";
import {
  CreateDeliverableRequestSchema,
  CreateDeliverableResponseSchema,
  DeliverableSpecResponseSchema,
  LifecycleStatusResponseSchema,
  ListDeliverablesResponseSchema,
  PutDeliverableSpecRequestSchema,
  SyncBlueprintRequestSchema,
  SyncBlueprintResponseSchema,
  normalizeTwoTierSpecKey,
  type CreateDeliverableRequest,
  type CreateDeliverableResponse,
  type DeliverableKind,
  type DeliverableSpecResponse,
  type LifecycleStatusResponse,
  type ListDeliverablesResponse,
  type PutDeliverableSpecRequest,
  type SyncBlueprintRequest,
  type SyncBlueprintResponse,
} from "../lib/validations/deliverables";
import {
  CollectPatternRequestSchema,
  DemotePatternRequestSchema,
  DocxIntakeRequestSchema,
  DocxIntakeResponseSchema,
  PatternLibraryActionResponseSchema,
  PatternLibraryListResponseSchema,
  PromotePatternRequestSchema,
  type CollectPatternRequest,
  type DemotePatternRequest,
  type DocxIntakeRequest,
  type DocxIntakeResponse,
  type PatternLibraryActionResponse,
  type PatternLibraryListResponse,
  type PatternScopeType,
  type PromotePatternRequest,
} from "../lib/validations/deliverable-patterns";

export interface PatternListQuery {
  kind?: DeliverableKind;
  scope?: PatternScopeType;
  capsuleId?: string;
}

export class DeliverablesClient {
  private readonly client: PresentationApiClientLike;

  constructor(client: PresentationApiClientLike = apiClient) {
    this.client = client;
  }

  async listDeliverables(projectId: string): Promise<ListDeliverablesResponse> {
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/deliverables`,
      ListDeliverablesResponseSchema,
      { method: "GET" }
    );
    return ListDeliverablesResponseSchema.parse(res);
  }

  async getProjectLifecycleStatus(
    projectId: string,
    opts?: { capsuleId?: string; kind?: DeliverableKind }
  ): Promise<LifecycleStatusResponse> {
    const params = new URLSearchParams();
    if (opts?.capsuleId) params.set("capsuleId", opts.capsuleId);
    if (opts?.kind) params.set("kind", opts.kind);
    const qs = params.toString();
    const path = qs
      ? `/api/v1/projects/${encodeURIComponent(projectId)}/lifecycle-status?${qs}`
      : `/api/v1/projects/${encodeURIComponent(projectId)}/lifecycle-status`;
    const res = await this.client.request(path, LifecycleStatusResponseSchema, {
      method: "GET",
    });
    return LifecycleStatusResponseSchema.parse(res);
  }

  async createDeliverable(
    projectId: string,
    body: CreateDeliverableRequest
  ): Promise<CreateDeliverableResponse> {
    const validated = CreateDeliverableRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/deliverables`,
      CreateDeliverableResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return CreateDeliverableResponseSchema.parse(res);
  }

  async getDeliverableSpec(
    projectId: string,
    capsuleId: string,
    specKey: string
  ): Promise<DeliverableSpecResponse> {
    const normalized = normalizeTwoTierSpecKey(specKey).canonicalKey;
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(capsuleId)}/specs/${encodeURIComponent(normalized)}`,
      DeliverableSpecResponseSchema,
      { method: "GET" }
    );
    return DeliverableSpecResponseSchema.parse(res);
  }

  async putDeliverableSpec(
    projectId: string,
    capsuleId: string,
    specKey: string,
    body: PutDeliverableSpecRequest
  ): Promise<DeliverableSpecResponse> {
    const normalized = normalizeTwoTierSpecKey(specKey).canonicalKey;
    const validated = PutDeliverableSpecRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(capsuleId)}/specs/${encodeURIComponent(normalized)}`,
      DeliverableSpecResponseSchema,
      {
        method: "PUT",
        body: JSON.stringify(validated),
      }
    );
    return DeliverableSpecResponseSchema.parse(res);
  }

  async syncDeliverableBlueprint(
    projectId: string,
    capsuleId: string,
    body: SyncBlueprintRequest
  ): Promise<SyncBlueprintResponse> {
    const validated = SyncBlueprintRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(capsuleId)}/sync-blueprint`,
      SyncBlueprintResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return SyncBlueprintResponseSchema.parse(res);
  }

  async listProjectPatterns(
    projectId: string,
    query?: PatternListQuery
  ): Promise<PatternLibraryListResponse> {
    const params = new URLSearchParams();
    if (query?.kind) params.set("kind", query.kind);
    if (query?.scope) params.set("scope", query.scope);
    if (query?.capsuleId) params.set("capsuleId", query.capsuleId);
    const qs = params.toString();
    const path = qs
      ? `/api/v1/projects/${encodeURIComponent(projectId)}/patterns?${qs}`
      : `/api/v1/projects/${encodeURIComponent(projectId)}/patterns`;
    const res = await this.client.request(path, PatternLibraryListResponseSchema, {
      method: "GET",
    });
    return PatternLibraryListResponseSchema.parse(res);
  }

  async collectProjectPattern(
    projectId: string,
    body: CollectPatternRequest
  ): Promise<PatternLibraryActionResponse> {
    const validated = CollectPatternRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/patterns/collect`,
      PatternLibraryActionResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return PatternLibraryActionResponseSchema.parse(res);
  }

  async promoteProjectPattern(
    projectId: string,
    body: PromotePatternRequest
  ): Promise<PatternLibraryActionResponse> {
    const validated = PromotePatternRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/patterns/promote`,
      PatternLibraryActionResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return PatternLibraryActionResponseSchema.parse(res);
  }

  async demoteProjectPattern(
    projectId: string,
    body: DemotePatternRequest
  ): Promise<PatternLibraryActionResponse> {
    const validated = DemotePatternRequestSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/patterns/demote`,
      PatternLibraryActionResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return PatternLibraryActionResponseSchema.parse(res);
  }

  async ingestDocxMaterial(body: DocxIntakeRequest): Promise<DocxIntakeResponse> {
    const validated = DocxIntakeRequestSchema.parse(body);
    const res = await this.client.request(
      "/api/v1/materials/docx-intake",
      DocxIntakeResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return DocxIntakeResponseSchema.parse(res);
  }
}

export const apiDeliverables = new DeliverablesClient();

export function listDeliverables(projectId: string): Promise<ListDeliverablesResponse> {
  return apiDeliverables.listDeliverables(projectId);
}

export function createDeliverable(
  projectId: string,
  body: CreateDeliverableRequest
): Promise<CreateDeliverableResponse> {
  return apiDeliverables.createDeliverable(projectId, body);
}

export function getDeliverableSpec(
  projectId: string,
  capsuleId: string,
  specKey: string
): Promise<DeliverableSpecResponse> {
  return apiDeliverables.getDeliverableSpec(projectId, capsuleId, specKey);
}

export function putDeliverableSpec(
  projectId: string,
  capsuleId: string,
  specKey: string,
  body: PutDeliverableSpecRequest
): Promise<DeliverableSpecResponse> {
  return apiDeliverables.putDeliverableSpec(projectId, capsuleId, specKey, body);
}

export function syncDeliverableBlueprint(
  projectId: string,
  capsuleId: string,
  body: SyncBlueprintRequest
): Promise<SyncBlueprintResponse> {
  return apiDeliverables.syncDeliverableBlueprint(projectId, capsuleId, body);
}

export function listProjectPatterns(
  projectId: string,
  query?: PatternListQuery
): Promise<PatternLibraryListResponse> {
  return apiDeliverables.listProjectPatterns(projectId, query);
}

export function collectProjectPattern(
  projectId: string,
  body: CollectPatternRequest
): Promise<PatternLibraryActionResponse> {
  return apiDeliverables.collectProjectPattern(projectId, body);
}

export function promoteProjectPattern(
  projectId: string,
  body: PromotePatternRequest
): Promise<PatternLibraryActionResponse> {
  return apiDeliverables.promoteProjectPattern(projectId, body);
}

export function demoteProjectPattern(
  projectId: string,
  body: DemotePatternRequest
): Promise<PatternLibraryActionResponse> {
  return apiDeliverables.demoteProjectPattern(projectId, body);
}

export function ingestDocxMaterial(body: DocxIntakeRequest): Promise<DocxIntakeResponse> {
  return apiDeliverables.ingestDocxMaterial(body);
}

export function getProjectLifecycleStatus(
  projectId: string,
  opts?: { capsuleId?: string; kind?: DeliverableKind }
): Promise<LifecycleStatusResponse> {
  return apiDeliverables.getProjectLifecycleStatus(projectId, opts);
}
