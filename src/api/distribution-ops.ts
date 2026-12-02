// @story 14.3
// @implements AC-01, AC-02, AC-03, AC-04, AC-05 (Plane 2 SuperAdmin Distribution Ops SDK — extends Plane 1 client-safe DistributionClient)
import {
  type BulkUpdateCatalogRequest,
  BulkUpdateCatalogRequestSchema,
  type BulkUpdateCatalogResponse,
  BulkUpdateCatalogResponseSchema,
  type IssueLicenseRequest,
  IssueLicenseRequestSchema,
  type IssueLicenseResponse,
  IssueLicenseResponseSchema,
  type IssueQuarantineRequest,
  IssueQuarantineRequestSchema,
  type IssueQuarantineResponse,
  IssueQuarantineResponseSchema,
  type ListCatalogResponse,
  ListCatalogResponseSchema,
  type ListDistributionAuditLogsResponse,
  ListDistributionAuditLogsResponseSchema,
  type ListExperimentsResponse,
  ListExperimentsResponseSchema,
  type ListLicensesResponse,
  ListLicensesResponseSchema,
  type ListQuarantinesResponse,
  ListQuarantinesResponseSchema,
  type ListRolloutsResponse,
  ListRolloutsResponseSchema,
  type PublishRolloutRequest,
  PublishRolloutRequestSchema,
  type PublishRolloutResponse,
  PublishRolloutResponseSchema,
  type UpsertCatalogPluginRequest,
  UpsertCatalogPluginRequestSchema,
  type UpsertCatalogPluginResponse,
  UpsertCatalogPluginResponseSchema,
  type UpsertExperimentRequest,
  UpsertExperimentRequestSchema,
  type UpsertExperimentResponse,
  UpsertExperimentResponseSchema,
} from "../lib/validations/distribution-ops";
import { DistributionClient, DistributionOpsApiError } from "./distribution-client";

export { DistributionClient, DistributionOpsApiError };
export {
  inspectOfflineLicenseToken,
  type OfflineLicenseInspectionResult,
} from "./offline-license-verifier";

export class DistributionOpsApiClient extends DistributionClient {
  listRollouts(sessionToken: string): Promise<ListRolloutsResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/releases/rollout",
      { method: "GET", sessionToken },
      ListRolloutsResponseSchema
    );
  }

  publishRollout(
    payload: PublishRolloutRequest,
    sessionToken: string
  ): Promise<PublishRolloutResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/releases/rollout",
      { method: "POST", sessionToken, body: PublishRolloutRequestSchema.parse(payload) },
      PublishRolloutResponseSchema
    );
  }

  listCatalog(sessionToken: string): Promise<ListCatalogResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/catalog",
      { method: "GET", sessionToken },
      ListCatalogResponseSchema
    );
  }

  upsertCatalogPlugin(
    payload: UpsertCatalogPluginRequest,
    sessionToken: string
  ): Promise<UpsertCatalogPluginResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/catalog",
      { method: "POST", sessionToken, body: UpsertCatalogPluginRequestSchema.parse(payload) },
      UpsertCatalogPluginResponseSchema
    );
  }

  bulkUpdateCatalog(
    payload: BulkUpdateCatalogRequest,
    sessionToken: string
  ): Promise<BulkUpdateCatalogResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/catalog/bulk",
      { method: "POST", sessionToken, body: BulkUpdateCatalogRequestSchema.parse(payload) },
      BulkUpdateCatalogResponseSchema
    );
  }

  listExperiments(sessionToken: string): Promise<ListExperimentsResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/experiments",
      { method: "GET", sessionToken },
      ListExperimentsResponseSchema
    );
  }

  upsertExperiment(
    payload: UpsertExperimentRequest,
    sessionToken: string
  ): Promise<UpsertExperimentResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/experiments",
      { method: "POST", sessionToken, body: UpsertExperimentRequestSchema.parse(payload) },
      UpsertExperimentResponseSchema
    );
  }

  listQuarantines(sessionToken: string): Promise<ListQuarantinesResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/quarantine",
      { method: "GET", sessionToken },
      ListQuarantinesResponseSchema
    );
  }

  issueQuarantine(
    payload: IssueQuarantineRequest,
    sessionToken: string
  ): Promise<IssueQuarantineResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/skills/quarantine",
      { method: "POST", sessionToken, body: IssueQuarantineRequestSchema.parse(payload) },
      IssueQuarantineResponseSchema
    );
  }

  listLicenses(sessionToken: string): Promise<ListLicensesResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/licenses",
      { method: "GET", sessionToken },
      ListLicensesResponseSchema
    );
  }

  issueLicense(
    payload: IssueLicenseRequest,
    sessionToken: string
  ): Promise<IssueLicenseResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/licenses",
      { method: "POST", sessionToken, body: IssueLicenseRequestSchema.parse(payload) },
      IssueLicenseResponseSchema
    );
  }

  listAuditLogs(sessionToken: string): Promise<ListDistributionAuditLogsResponse> {
    return this.requestDistParsed(
      "/api/v1/distribution-ops/audit-logs",
      { method: "GET", sessionToken },
      ListDistributionAuditLogsResponseSchema
    );
  }
}

export type DistributionOpsApiPort = Pick<
  DistributionOpsApiClient,
  | "listRollouts"
  | "publishRollout"
  | "listCatalog"
  | "upsertCatalogPlugin"
  | "bulkUpdateCatalog"
  | "listExperiments"
  | "upsertExperiment"
  | "listQuarantines"
  | "issueQuarantine"
  | "listLicenses"
  | "issueLicense"
  | "listAuditLogs"
>;

export const apiDistributionOps = new DistributionOpsApiClient();
