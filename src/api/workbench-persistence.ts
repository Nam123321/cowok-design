// @story 15.1
// @implements Wave 1B Typed Domain SDK for Workbench Persistence (Standalone Sessions, Workspace Tabs, Chart Drafts)
import {
  ChartDraftKeySchema,
  CreateStandaloneChatSessionRequestSchema,
  DeleteChatSessionResponseSchema,
  GetChartDraftResponseSchema,
  ListStandaloneChatSessionsResponseSchema,
  PatchChatSessionRequestSchema,
  PutChartDraftRequestSchema,
  PutChartDraftResponseSchema,
  PutWorkspaceTabsRequestSchema,
  StandaloneChatSessionDtoSchema,
  WorkspaceTabsResponseSchema,
  type CreateStandaloneChatSessionRequest,
  type DeleteChatSessionResponse,
  type GetChartDraftResponse,
  type ListStandaloneChatSessionsResponse,
  type PatchChatSessionRequest,
  type PutChartDraftRequest,
  type PutChartDraftResponse,
  type PutWorkspaceTabsRequest,
  type StandaloneChatSessionDto,
  type WorkspaceTabsResponse,
} from "../lib/validations/workbench-persistence";
import {
  type HarnessDaemonClientConfig,
  HarnessDaemonApiError,
  HarnessDaemonTransport,
} from "./harness-daemon-transport";

export { HarnessDaemonApiError as WorkbenchPersistenceApiError };

export class WorkbenchPersistenceClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  async listStandaloneSessions(): Promise<ListStandaloneChatSessionsResponse> {
    const raw = await this.request(
      "/api/v1/chat-sessions/standalone",
      ListStandaloneChatSessionsResponseSchema,
      { method: "GET" }
    );
    return ListStandaloneChatSessionsResponseSchema.parse(raw);
  }

  async createStandaloneSession(
    input: CreateStandaloneChatSessionRequest
  ): Promise<StandaloneChatSessionDto> {
    const validated = CreateStandaloneChatSessionRequestSchema.parse(input);
    const raw = await this.request(
      "/api/v1/chat-sessions/standalone",
      StandaloneChatSessionDtoSchema,
      {
        method: "POST",
        body: JSON.stringify(validated),
      }
    );
    return StandaloneChatSessionDtoSchema.parse(raw);
  }

  async patchChatSession(
    sessionId: string,
    input: PatchChatSessionRequest
  ): Promise<StandaloneChatSessionDto> {
    const validated = PatchChatSessionRequestSchema.parse(input);
    const sid = encodeURIComponent(sessionId);
    const raw = await this.request(
      `/api/v1/chat-sessions/${sid}`,
      StandaloneChatSessionDtoSchema,
      {
        method: "PATCH",
        body: JSON.stringify(validated),
      }
    );
    return StandaloneChatSessionDtoSchema.parse(raw);
  }

  async deleteChatSession(sessionId: string): Promise<DeleteChatSessionResponse> {
    const sid = encodeURIComponent(sessionId);
    const raw = await this.request(
      `/api/v1/chat-sessions/${sid}`,
      DeleteChatSessionResponseSchema,
      { method: "DELETE" }
    );
    return DeleteChatSessionResponseSchema.parse(raw);
  }

  async getWorkspaceTabs(projectId: string, sessionId?: string): Promise<WorkspaceTabsResponse> {
    const pid = encodeURIComponent(projectId);
    const cleanSid = sessionId?.trim();
    const qs = cleanSid ? `?sessionId=${encodeURIComponent(cleanSid)}` : "";
    const raw = await this.request(
      `/api/v1/projects/${pid}/workspace-tabs${qs}`,
      WorkspaceTabsResponseSchema,
      { method: "GET" }
    );
    return WorkspaceTabsResponseSchema.parse(raw);
  }

  async putWorkspaceTabs(
    projectId: string,
    input: PutWorkspaceTabsRequest,
    sessionId?: string
  ): Promise<WorkspaceTabsResponse> {
    const validated = PutWorkspaceTabsRequestSchema.parse(input);
    const pid = encodeURIComponent(projectId);
    const cleanSid = sessionId?.trim();
    const qs = cleanSid ? `?sessionId=${encodeURIComponent(cleanSid)}` : "";
    const raw = await this.request(
      `/api/v1/projects/${pid}/workspace-tabs${qs}`,
      WorkspaceTabsResponseSchema,
      {
        method: "PUT",
        body: JSON.stringify(validated),
      }
    );
    return WorkspaceTabsResponseSchema.parse(raw);
  }

  async getSessionCanvasTabs(sessionId: string): Promise<WorkspaceTabsResponse> {
    const sid = encodeURIComponent(sessionId);
    const raw = await this.request(
      `/api/v1/chat-sessions/${sid}/canvas-tabs`,
      WorkspaceTabsResponseSchema,
      { method: "GET" }
    );
    return WorkspaceTabsResponseSchema.parse(raw);
  }

  async putSessionCanvasTabs(
    sessionId: string,
    input: PutWorkspaceTabsRequest
  ): Promise<WorkspaceTabsResponse> {
    const validated = PutWorkspaceTabsRequestSchema.parse(input);
    const sid = encodeURIComponent(sessionId);
    const raw = await this.request(
      `/api/v1/chat-sessions/${sid}/canvas-tabs`,
      WorkspaceTabsResponseSchema,
      {
        method: "PUT",
        body: JSON.stringify(validated),
      }
    );
    return WorkspaceTabsResponseSchema.parse(raw);
  }

  async getChartDraft(projectId: string, draftKey: string): Promise<GetChartDraftResponse> {
    const validatedKey = ChartDraftKeySchema.parse(draftKey);
    const pid = encodeURIComponent(projectId);
    const key = encodeURIComponent(validatedKey);
    const raw = await this.request(
      `/api/v1/projects/${pid}/chart-drafts/${key}`,
      GetChartDraftResponseSchema,
      { method: "GET" }
    );
    return GetChartDraftResponseSchema.parse(raw);
  }

  async putChartDraft(
    projectId: string,
    draftKey: string,
    input: PutChartDraftRequest
  ): Promise<PutChartDraftResponse> {
    const validatedKey = ChartDraftKeySchema.parse(draftKey);
    const validated = PutChartDraftRequestSchema.parse(input);
    const pid = encodeURIComponent(projectId);
    const key = encodeURIComponent(validatedKey);
    const raw = await this.request(
      `/api/v1/projects/${pid}/chart-drafts/${key}`,
      PutChartDraftResponseSchema,
      {
        method: "PUT",
        body: JSON.stringify(validated),
      }
    );
    return PutChartDraftResponseSchema.parse(raw);
  }
}

export const apiWorkbenchPersistence = new WorkbenchPersistenceClient();
export default apiWorkbenchPersistence;
