// @story 10.3
// @implements AC-01, AC-02, AC-03, AC-04 (Typed Anti-Slop Design Tournament, /crystallize & advisor Domain SDK enforcing runtime .parse() on every boundary)
import { z } from "zod";
import {
  type AdvisorEvolveRequest,
  AdvisorEvolveRequestSchema,
  type AdvisorEvolveResponse,
  AdvisorEvolveResponseSchema,
  type CrystallizeRequest,
  CrystallizeRequestSchema,
  type CrystallizeResponse,
  CrystallizeResponseSchema,
  type ListTournamentRunsResponse,
  ListTournamentRunsResponseSchema,
  type SelectTournamentVariantRequest,
  SelectTournamentVariantRequestSchema,
  type SelectTournamentVariantResponse,
  SelectTournamentVariantResponseSchema,
  type StartTournamentRequest,
  StartTournamentRequestSchema,
  type StartTournamentResponse,
  StartTournamentResponseSchema,
  TournamentErrorResponseSchema,
} from "@/lib/validations/tournament";
import {
  type OptionalPeerCatalogMeta,
  OptionalPeerCatalogMetaSchema,
  type OptionalPeerManifest,
  OptionalPeerManifestSchema,
  type SkillCatalogCacheParity,
  SkillCatalogCacheParitySchema,
  type SkillsCatalogResponse,
  SkillsCatalogResponseSchema,
  type TournamentGenuiStartExtension,
  TournamentGenuiStartExtensionSchema,
} from "@/lib/validations/tournament-genui";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";

const HTTP_BAD_REQUEST = 400;
const MIN_TOURNAMENT_RUNS_LIMIT = 1;
const DEFAULT_TOURNAMENT_RUNS_LIMIT = 20;
const MAX_TOURNAMENT_RUNS_LIMIT = 50;

export class TournamentApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;
  readonly requestId?: string;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    field?: string;
    requestId?: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "TournamentApiError";
    this.status = params.status;
    this.code = params.code;
    this.field = params.field;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}

async function parseTournamentError(res: Response): Promise<TournamentApiError> {
  try {
    const rawJson: unknown = await res.json();
    const parsed = TournamentErrorResponseSchema.safeParse(rawJson);
    if (parsed.success) {
      return new TournamentApiError({
        status: res.status,
        code: parsed.data.error.code,
        message: parsed.data.error.message,
        field: parsed.data.error.field,
        requestId: parsed.data.error.requestId,
        details: parsed.data.error.details,
      });
    }
    const fallback = rawJson as {
      error?: { code?: string; message?: string; details?: Record<string, unknown> };
    };
    return new TournamentApiError({
      status: res.status,
      code: fallback?.error?.code ?? "REQUEST_FAILED",
      message: fallback?.error?.message ?? `Request failed (${res.status})`,
      details: fallback?.error?.details,
    });
  } catch {
    return new TournamentApiError({
      status: res.status,
      code: "REQUEST_FAILED",
      message: `Request failed (${res.status})`,
    });
  }
}

export class TournamentApiClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  private async postJson<T>(
    path: string,
    body: unknown,
    responseSchema: z.ZodType<T, z.ZodTypeDef, unknown>,
    opts?: { signal?: AbortSignal }
  ): Promise<T> {
    const res = await this.fetchAuthedResponse(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: opts?.signal,
    });
    if (!res.ok) throw await parseTournamentError(res);
    return responseSchema.parse(await res.json());
  }

  private async getJson<T>(
    path: string,
    responseSchema: z.ZodType<T, z.ZodTypeDef, unknown>,
    opts?: { signal?: AbortSignal }
  ): Promise<T> {
    const res = await this.fetchAuthedResponse(path, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: opts?.signal,
    });
    if (!res.ok) throw await parseTournamentError(res);
    return responseSchema.parse(await res.json());
  }

  startTournament(
    payload: z.input<typeof StartTournamentRequestSchema>,
    opts?: { signal?: AbortSignal }
  ): Promise<StartTournamentResponse> {
    const validated: StartTournamentRequest = StartTournamentRequestSchema.parse(payload);
    return this.postJson("/api/v1/tournament/start", validated, StartTournamentResponseSchema, opts);
  }

  startGenuiTournament(
    base: Omit<z.input<typeof StartTournamentRequestSchema>, "genuiLevelTarget" | "includeDiagramPack" | "axisGenuiDirective">,
    genui: z.input<typeof TournamentGenuiStartExtensionSchema>,
    opts?: { signal?: AbortSignal }
  ): Promise<StartTournamentResponse> {
    const parsedGenui: TournamentGenuiStartExtension =
      TournamentGenuiStartExtensionSchema.parse(genui);
    return this.startTournament({ ...base, ...parsedGenui }, opts);
  }

  parseOptionalPeerManifest(raw: unknown): OptionalPeerManifest {
    return OptionalPeerManifestSchema.parse(raw);
  }

  parseOptionalPeerCatalogMeta(raw: unknown): OptionalPeerCatalogMeta {
    return OptionalPeerCatalogMetaSchema.parse(raw);
  }

  parseSkillCatalogCacheParity(raw: unknown): SkillCatalogCacheParity {
    return SkillCatalogCacheParitySchema.parse(raw);
  }

  getSkillsCatalog(
    projectId: string,
    query?: string,
    signal?: AbortSignal
  ): Promise<SkillsCatalogResponse> {
    const trimmedProjectId = projectId.trim();
    if (!trimmedProjectId) {
      throw new TournamentApiError({
        status: HTTP_BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "projectId must not be empty",
        field: "projectId",
      });
    }
    const qs = new URLSearchParams({ projectId: trimmedProjectId });
    const trimmedQuery = query?.trim();
    if (trimmedQuery) {
      qs.set("q", trimmedQuery);
    }
    return this.getJson(
      `/api/v1/skills/catalog?${qs.toString()}`,
      SkillsCatalogResponseSchema,
      { signal }
    );
  }

  selectWinner(
    payload: z.input<typeof SelectTournamentVariantRequestSchema>,
    opts?: { signal?: AbortSignal }
  ): Promise<SelectTournamentVariantResponse> {
    const validated: SelectTournamentVariantRequest =
      SelectTournamentVariantRequestSchema.parse(payload);
    return this.postJson(
      "/api/v1/tournament/select",
      validated,
      SelectTournamentVariantResponseSchema,
      opts
    );
  }

  listRuns(projectId: string, limit = DEFAULT_TOURNAMENT_RUNS_LIMIT): Promise<ListTournamentRunsResponse> {
    const qs = new URLSearchParams({
      projectId: projectId.trim(),
      limit: String(Math.max(MIN_TOURNAMENT_RUNS_LIMIT, Math.min(MAX_TOURNAMENT_RUNS_LIMIT, Math.trunc(limit)))),
    });
    return this.getJson(`/api/v1/tournament/runs?${qs.toString()}`, ListTournamentRunsResponseSchema);
  }

  getRunDetail(projectId: string, runId: string, opts?: { signal?: AbortSignal }): Promise<StartTournamentResponse> {
    const qs = new URLSearchParams({ projectId: projectId.trim() });
    return this.getJson(
      `/api/v1/tournament/runs/${encodeURIComponent(runId.trim())}?${qs.toString()}`,
      StartTournamentResponseSchema,
      opts
    );
  }

  crystallize(
    payload: z.input<typeof CrystallizeRequestSchema>
  ): Promise<CrystallizeResponse> {
    const validated: CrystallizeRequest = CrystallizeRequestSchema.parse(payload);
    return this.postJson("/api/v1/crystallize", validated, CrystallizeResponseSchema);
  }

  evolveAdvisor(
    payload: z.input<typeof AdvisorEvolveRequestSchema>
  ): Promise<AdvisorEvolveResponse> {
    const validated: AdvisorEvolveRequest = AdvisorEvolveRequestSchema.parse(payload);
    return this.postJson("/api/v1/advisor/evolve", validated, AdvisorEvolveResponseSchema);
  }
}

export function createTournamentApiClient(
  config: HarnessDaemonClientConfig = {}
): TournamentApiClient {
  return new TournamentApiClient(config);
}
