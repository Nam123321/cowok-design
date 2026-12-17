// @story 04.1
// @implements AC-03, AC-04, AC-05, AC-06, AC-07, AC-08
import {
  BatchUpdateNodePositionsInput,
  BatchUpdateNodePositionsPayloadSchema,
  BatchUpdateNodePositionsResponseSchema,
  CreateFlowNodeInput,
  CreateFlowNodePayloadSchema,
  CreateFlowTransitionInput,
  CreateFlowTransitionPayloadSchema,
  DeleteFlowNodeResponseSchema,
  DeleteTransitionResponseSchema,
  DeployDraftInput,
  DeployDraftResponseSchema,
  DeployFlowDraftPayloadSchema,
  FlowGraphSnapshot,
  FlowGraphSnapshotDTOSchema,
  FlowNodeResponse,
  FlowNodeResponseDTOSchema,
  FlowTransitionResponse,
  FlowTransitionResponseDTOSchema,
  UpdateFlowNodeInput,
  UpdateFlowNodePayloadSchema,
  UpdateFlowTransitionInput,
  UpdateFlowTransitionPayloadSchema,
} from "../lib/validations/flow-workbench";
import {
  CreateFlowPortalInput,
  CreateFlowPortalPayloadSchema,
  CreateFlowPortalResponseDTOSchema,
} from "../lib/validations/flow-portal";
import { ApiClientConfig, FlowApiError, FlowWorkbenchTransport } from "./flow-workbench-client";

export type { ApiClientConfig };
export { FlowApiError };

function buildIfMatchHeaders(explicitIfMatch?: string | number, expectedRevision?: number): Record<string, string> {
  if (explicitIfMatch !== undefined) return { "If-Match": String(explicitIfMatch) };
  if (expectedRevision !== undefined) return { "If-Match": String(expectedRevision) };
  return {};
}

export class FlowWorkbenchClient extends FlowWorkbenchTransport {
  async getSnapshot(projectId: string, portalKey?: string, sessionId?: string): Promise<FlowGraphSnapshot> {
    const search = new URLSearchParams();
    if (portalKey && portalKey.trim().length > 0) search.set("portalKey", portalKey.trim());
    if (sessionId && sessionId.trim().length > 0) search.set("sessionId", sessionId.trim());
    const qs = search.toString() ? `?${search.toString()}` : "";
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/snapshot${qs}`);
    return FlowGraphSnapshotDTOSchema.parse(raw);
  }

  async createPortal(projectId: string, input: CreateFlowPortalInput) {
    const validated = CreateFlowPortalPayloadSchema.parse(input);
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/portals`, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return CreateFlowPortalResponseDTOSchema.parse(raw);
  }

  async getNodes(projectId: string, portalKey?: string, sessionId?: string): Promise<FlowNodeResponse[]> {
    const search = new URLSearchParams();
    if (portalKey && portalKey.trim().length > 0) search.set("portalKey", portalKey.trim());
    if (sessionId && sessionId.trim().length > 0) search.set("sessionId", sessionId.trim());
    const qs = search.toString() ? `?${search.toString()}` : "";
    const raw = await this.request<unknown[]>(`/api/projects/${encodeURIComponent(projectId)}/flow/nodes${qs}`);
    return raw.map((item) => FlowNodeResponseDTOSchema.parse(item));
  }

  async createNode(projectId: string, input: CreateFlowNodeInput): Promise<FlowNodeResponse> {
    const validated = CreateFlowNodePayloadSchema.parse(input);
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/nodes`, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return FlowNodeResponseDTOSchema.parse(raw);
  }

  async updateNode(
    projectId: string,
    nodeId: string,
    input: UpdateFlowNodeInput,
    options?: { ifMatch?: string | number }
  ): Promise<FlowNodeResponse> {
    const validated = UpdateFlowNodePayloadSchema.parse(input);
    const headers = buildIfMatchHeaders(options?.ifMatch, validated.expectedRevision);
    const raw = await this.request<unknown>(
      `/api/projects/${encodeURIComponent(projectId)}/flow/nodes/${encodeURIComponent(nodeId)}`,
      { method: "PATCH", headers, body: JSON.stringify(validated) }
    );
    return FlowNodeResponseDTOSchema.parse(raw);
  }

  async batchUpdateNodePositions(projectId: string, input: BatchUpdateNodePositionsInput) {
    const validated = BatchUpdateNodePositionsPayloadSchema.parse(input);
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/nodes/positions`, {
      method: "PATCH",
      body: JSON.stringify(validated),
    });
    return BatchUpdateNodePositionsResponseSchema.parse(raw);
  }

  async deleteNode(projectId: string, nodeId: string, query?: { expectedVersion?: number; expectedGraphVersion?: number }) {
    const qs = new URLSearchParams();
    if (query?.expectedVersion !== undefined) qs.set("expectedVersion", String(query.expectedVersion));
    if (query?.expectedGraphVersion !== undefined) qs.set("expectedGraphVersion", String(query.expectedGraphVersion));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const raw = await this.request<unknown>(
      `/api/projects/${encodeURIComponent(projectId)}/flow/nodes/${encodeURIComponent(nodeId)}${suffix}`,
      { method: "DELETE" }
    );
    return DeleteFlowNodeResponseSchema.parse(raw);
  }

  async getTransitions(projectId: string, portalKey?: string, sessionId?: string): Promise<FlowTransitionResponse[]> {
    const search = new URLSearchParams();
    if (portalKey && portalKey.trim().length > 0) search.set("portalKey", portalKey.trim());
    if (sessionId && sessionId.trim().length > 0) search.set("sessionId", sessionId.trim());
    const qs = search.toString() ? `?${search.toString()}` : "";
    const raw = await this.request<unknown[]>(`/api/projects/${encodeURIComponent(projectId)}/flow/transitions${qs}`);
    return raw.map((item) => FlowTransitionResponseDTOSchema.parse(item));
  }

  async createTransition(projectId: string, input: CreateFlowTransitionInput): Promise<FlowTransitionResponse> {
    const validated = CreateFlowTransitionPayloadSchema.parse(input);
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/transitions`, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return FlowTransitionResponseDTOSchema.parse(raw);
  }

  async updateTransition(
    projectId: string,
    transitionId: string,
    input: UpdateFlowTransitionInput,
    options?: { ifMatch?: string | number }
  ): Promise<FlowTransitionResponse> {
    const validated = UpdateFlowTransitionPayloadSchema.parse(input);
    const headers = buildIfMatchHeaders(options?.ifMatch, validated.expectedRevision);
    const raw = await this.request<unknown>(
      `/api/projects/${encodeURIComponent(projectId)}/flow/transitions/${encodeURIComponent(transitionId)}`,
      { method: "PATCH", headers, body: JSON.stringify(validated) }
    );
    return FlowTransitionResponseDTOSchema.parse(raw);
  }

  async deleteTransition(projectId: string, transitionId: string, query?: { expectedVersion?: number }) {
    const qs = query?.expectedVersion !== undefined ? `?expectedVersion=${query.expectedVersion}` : "";
    const raw = await this.request<unknown>(
      `/api/projects/${encodeURIComponent(projectId)}/flow/transitions/${encodeURIComponent(transitionId)}${qs}`,
      { method: "DELETE" }
    );
    return DeleteTransitionResponseSchema.parse(raw);
  }

  async deployDraft(
    projectId: string,
    input: DeployDraftInput,
    options?: { ifMatch?: string | number; idempotencyKey?: string }
  ): Promise<FlowGraphSnapshot> {
    const validated = DeployFlowDraftPayloadSchema.parse(input);
    const headers = buildIfMatchHeaders(options?.ifMatch, validated.expectedRevision);
    if (options?.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }
    const raw = await this.request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/flow/deploy-draft`, {
      method: "POST",
      headers,
      body: JSON.stringify(validated),
    });
    return DeployDraftResponseSchema.parse(raw);
  }
}

const defaultFlowClient = new FlowWorkbenchClient();

export const apiFlowWorkbench = {
  getSnapshot: (projectId: string, portalKey?: string, sessionId?: string) =>
    defaultFlowClient.getSnapshot(projectId, portalKey, sessionId),
  createPortal: (projectId: string, input: CreateFlowPortalInput) => defaultFlowClient.createPortal(projectId, input),
  getNodes: (projectId: string, portalKey?: string, sessionId?: string) =>
    defaultFlowClient.getNodes(projectId, portalKey, sessionId),
  createNode: (projectId: string, input: CreateFlowNodeInput) => defaultFlowClient.createNode(projectId, input),
  updateNode: (
    projectId: string,
    nodeId: string,
    input: UpdateFlowNodeInput,
    options?: { ifMatch?: string | number }
  ) => defaultFlowClient.updateNode(projectId, nodeId, input, options),
  batchUpdateNodePositions: (projectId: string, input: BatchUpdateNodePositionsInput) =>
    defaultFlowClient.batchUpdateNodePositions(projectId, input),
  deleteNode: (projectId: string, nodeId: string, query?: { expectedVersion?: number; expectedGraphVersion?: number }) =>
    defaultFlowClient.deleteNode(projectId, nodeId, query),
  getTransitions: (projectId: string) => defaultFlowClient.getTransitions(projectId),
  createTransition: (projectId: string, input: CreateFlowTransitionInput) =>
    defaultFlowClient.createTransition(projectId, input),
  updateTransition: (
    projectId: string,
    transitionId: string,
    input: UpdateFlowTransitionInput,
    options?: { ifMatch?: string | number }
  ) => defaultFlowClient.updateTransition(projectId, transitionId, input, options),
  deleteTransition: (projectId: string, transitionId: string, query?: { expectedVersion?: number }) =>
    defaultFlowClient.deleteTransition(projectId, transitionId, query),
  deployDraft: (
    projectId: string,
    input: DeployDraftInput,
    options?: { ifMatch?: string | number; idempotencyKey?: string }
  ) => defaultFlowClient.deployDraft(projectId, input, options),
};
