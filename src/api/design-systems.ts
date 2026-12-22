// @story 17.11
// @implements AC-03, MG-05 (Runtime-Validated Domain SDK for Bundled Design Systems Library, Application & Audit)
import { apiClient, type PresentationApiClientLike } from "./presentation";
import {
  ApplyDesignSystemResponseSchema,
  AuditDesignSystemResponseSchema,
  DesignSystemDetailResponseSchema,
  ListDesignSystemsResponseSchema,
  type ApplyDesignSystemResponse,
  type AuditDesignSystemResponse,
  type DesignSystemDetailResponse,
  type ListDesignSystemsResponse,
} from "../lib/validations/design-systems";

export interface ListDesignSystemsParams {
  q?: string;
  category?: string;
  platform?: string;
  themeMode?: string;
  slice?: "components";
  limit?: number;
  offset?: number;
}

export class DesignSystemsClient {
  private readonly client: PresentationApiClientLike;

  constructor(client: PresentationApiClientLike = apiClient) {
    this.client = client;
  }

  async listDesignSystems(params: ListDesignSystemsParams = {}): Promise<ListDesignSystemsResponse> {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.category?.trim() && params.category !== "all") qs.set("category", params.category.trim());
    if (params.platform?.trim() && params.platform !== "all") qs.set("platform", params.platform.trim());
    if (params.themeMode?.trim() && params.themeMode !== "all") qs.set("themeMode", params.themeMode.trim());
    if (params.slice) qs.set("slice", params.slice);
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    if (params.offset !== undefined) qs.set("offset", String(params.offset));
    const qStr = qs.toString();
    const res = await this.client.request(
      `/api/v1/design-systems${qStr ? `?${qStr}` : ""}`,
      ListDesignSystemsResponseSchema,
      { method: "GET" }
    );
    return ListDesignSystemsResponseSchema.parse(res);
  }

  async getDesignSystemDetail(slug: string): Promise<DesignSystemDetailResponse> {
    const res = await this.client.request(
      `/api/v1/design-systems/${encodeURIComponent(slug)}`,
      DesignSystemDetailResponseSchema,
      { method: "GET" }
    );
    return DesignSystemDetailResponseSchema.parse(res);
  }

  async applyDesignSystemToProject(
    projectId: string,
    slug: string,
    opts?: { mode?: "preview" | "apply"; confirmLockedRuleOverride?: boolean }
  ): Promise<ApplyDesignSystemResponse> {
    const res = await this.client.request(
      `/api/v1/projects/${encodeURIComponent(projectId)}/design-systems/${encodeURIComponent(slug)}/apply`,
      ApplyDesignSystemResponseSchema,
      {
        method: "POST",
        body: JSON.stringify({
          mode: opts?.mode ?? "apply",
          confirmLockedRuleOverride: Boolean(opts?.confirmLockedRuleOverride),
        }),
      }
    );
    return ApplyDesignSystemResponseSchema.parse(res);
  }

  async auditDesignSystem(slug: string, html: string, css?: string): Promise<AuditDesignSystemResponse> {
    const res = await this.client.request(
      `/api/v1/design-systems/${encodeURIComponent(slug)}/audit`,
      AuditDesignSystemResponseSchema,
      {
        method: "POST",
        body: JSON.stringify({ html, ...(css ? { css } : {}) }),
      }
    );
    return AuditDesignSystemResponseSchema.parse(res);
  }
}

export const apiDesignSystems = new DesignSystemsClient();

export const listDesignSystems = (params?: ListDesignSystemsParams) => apiDesignSystems.listDesignSystems(params);
export const getDesignSystemDetail = (slug: string) => apiDesignSystems.getDesignSystemDetail(slug);
export const applyDesignSystemToProject = (
  projectId: string,
  slug: string,
  opts?: { mode?: "preview" | "apply"; confirmLockedRuleOverride?: boolean }
) => apiDesignSystems.applyDesignSystemToProject(projectId, slug, opts);
export const auditDesignSystem = (slug: string, html: string, css?: string) =>
  apiDesignSystems.auditDesignSystem(slug, html, css);
