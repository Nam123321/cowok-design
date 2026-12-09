// @story 17.5
// @implements AC-01, AC-02, AC-04 (Prep Lab & Choreography Domain API SDK — enforces runtime .parse())
import { apiClient, type PresentationApiClientLike } from "./presentation";
import { HarnessDaemonTransport } from "./harness-daemon-transport";
import {
  ListPrepLabAssetsResponseSchema,
  UpsertPrepLabAssetInputSchema,
  UpsertPrepLabAssetResponseSchema,
  type ListPrepLabAssetsResponse,
  type UpsertPrepLabAssetInput,
  type UpsertPrepLabAssetResponse,
} from "../lib/validations/prep-lab";
import {
  ExportFxPackageInputSchema,
  FxExportPackageResponseSchema,
  ListChoreographyTimelinesResponseSchema,
  UpsertChoreographyTimelineInputSchema,
  UpsertChoreographyTimelineResponseSchema,
  type ExportFxPackageInput,
  type FxExportPackageResponse,
  type ListChoreographyTimelinesResponse,
  type UpsertChoreographyTimelineInput,
  type UpsertChoreographyTimelineResponse,
} from "../lib/validations/choreography";

const prepLabBlobTransport = new (class PrepLabBlobTransport extends HarnessDaemonTransport {
  async fetchBlob(path: string): Promise<Blob> {
    const res = await this.fetchAuthedResponse(path, { method: "GET" });
    if (!res.ok) {
      throw new Error(`Asset content fetch failed (${res.status})`);
    }
    return res.blob();
  }
})();

export interface PrepLabListQuery {
  prepMode?: string;
  capsuleId?: string;
  producerKind?: string;
}

interface BlobFetchCapableClient {
  fetchAssetBlob: (path: string) => Promise<Blob>;
}

function hasFetchAssetBlob(client: unknown): client is BlobFetchCapableClient {
  return (
    typeof client === "object" &&
    client !== null &&
    "fetchAssetBlob" in client &&
    typeof (client as { fetchAssetBlob?: unknown }).fetchAssetBlob === "function"
  );
}

export class PrepLabClient {
  private readonly client: PresentationApiClientLike;

  constructor(client: PresentationApiClientLike = apiClient) {
    this.client = client;
  }

  async listAssets(
    projectId: string,
    query: PrepLabListQuery = {}
  ): Promise<ListPrepLabAssetsResponse> {
    const qs = new URLSearchParams();
    if (query.prepMode) qs.set("prepMode", query.prepMode);
    if (query.capsuleId) qs.set("capsuleId", query.capsuleId);
    if (query.producerKind) qs.set("producerKind", query.producerKind);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/prep-lab/assets${suffix}`,
      ListPrepLabAssetsResponseSchema,
      { method: "GET" }
    );
    return ListPrepLabAssetsResponseSchema.parse(res);
  }

  async upsertAsset(
    projectId: string,
    body: UpsertPrepLabAssetInput
  ): Promise<UpsertPrepLabAssetResponse> {
    const payload = UpsertPrepLabAssetInputSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/prep-lab/assets`,
      UpsertPrepLabAssetResponseSchema,
      { method: "POST", body: JSON.stringify(payload) }
    );
    return UpsertPrepLabAssetResponseSchema.parse(res);
  }

  async listChoreographyTimelines(
    projectId: string
  ): Promise<ListChoreographyTimelinesResponse> {
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/choreography/timeline`,
      ListChoreographyTimelinesResponseSchema,
      { method: "GET" }
    );
    return ListChoreographyTimelinesResponseSchema.parse(res);
  }

  async upsertChoreographyTimeline(
    projectId: string,
    body: UpsertChoreographyTimelineInput
  ): Promise<UpsertChoreographyTimelineResponse> {
    const payload = UpsertChoreographyTimelineInputSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/choreography/timeline`,
      UpsertChoreographyTimelineResponseSchema,
      { method: "POST", body: JSON.stringify(payload) }
    );
    return UpsertChoreographyTimelineResponseSchema.parse(res);
  }

  async exportFxPackage(
    projectId: string,
    body: ExportFxPackageInput
  ): Promise<FxExportPackageResponse> {
    const payload = ExportFxPackageInputSchema.parse(body);
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/export/fx-package`,
      FxExportPackageResponseSchema,
      { method: "POST", body: JSON.stringify(payload) }
    );
    return FxExportPackageResponseSchema.parse(res);
  }

  async fetchAssetBlob(projectId: string, assetId: string): Promise<Blob> {
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/prep-lab/assets/${encodeURIComponent(assetId)}/content`;
    if (hasFetchAssetBlob(this.client)) {
      return this.client.fetchAssetBlob(path);
    }
    return prepLabBlobTransport.fetchBlob(path);
  }
}

export const prepLabClient = new PrepLabClient();
