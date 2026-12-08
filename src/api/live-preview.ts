// @story 17.8
// @implements AC-05, AC-06, AC-08 (Typed Live 3D Proxy, Verification & React Fiber Message SDK — MG-05 Compliant)
import { HarnessDaemonTransport, type HarnessDaemonClientConfig } from "./harness-daemon-transport";
import {
  Detect3dRequestSchema,
  Detect3dResponseSchema,
  ReactFiberSelectionEventSchema,
  StartLivePreviewRequestSchema,
  StartLivePreviewResponseSchema,
  StopLivePreviewResponseSchema,
  VerifyLiveRequestSchema,
  VerifyLiveResponseSchema,
  type Detect3dRequest,
  type Detect3dResponse,
  type ReactFiberSelectionEvent,
  type StartLivePreviewRequest,
  type StartLivePreviewResponse,
  type StopLivePreviewResponse,
  type VerifyLiveRequest,
  type VerifyLiveResponse,
} from "../lib/validations/live-preview";

export function parseReactFiberMessage(
  rawData: unknown,
  expectedSessionId: string,
  expectedBridgeSecret: string
): ReactFiberSelectionEvent | null {
  const parsed = ReactFiberSelectionEventSchema.safeParse(rawData);
  if (!parsed.success) return null;
  if (!expectedSessionId || !expectedBridgeSecret) return null;
  if (
    parsed.data.sessionId !== expectedSessionId ||
    parsed.data.bridgeSecret !== expectedBridgeSecret
  ) {
    return null;
  }
  return parsed.data;
}

export class LivePreviewClient extends HarnessDaemonTransport {
  constructor(config: HarnessDaemonClientConfig = {}) {
    super(config);
  }

  async detect3d(
    projectId: string,
    screenId: string,
    input: Detect3dRequest
  ): Promise<Detect3dResponse> {
    const validated = Detect3dRequestSchema.parse(input);
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screenId)}/detect-3d`;
    const res = await this.request(path, Detect3dResponseSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return Detect3dResponseSchema.parse(res);
  }

  async startLivePreview(
    projectId: string,
    screenId: string,
    input: StartLivePreviewRequest
  ): Promise<StartLivePreviewResponse> {
    const validated = StartLivePreviewRequestSchema.parse(input);
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screenId)}/live-preview/start`;
    const res = await this.request(path, StartLivePreviewResponseSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return StartLivePreviewResponseSchema.parse(res);
  }

  async stopLivePreview(projectId: string, screenId: string): Promise<StopLivePreviewResponse> {
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screenId)}/live-preview/stop`;
    const res = await this.request(path, StopLivePreviewResponseSchema, {
      method: "DELETE",
    });
    return StopLivePreviewResponseSchema.parse(res);
  }

  async verifyLive(
    projectId: string,
    screenId: string,
    input: VerifyLiveRequest = {}
  ): Promise<VerifyLiveResponse> {
    const validated = VerifyLiveRequestSchema.parse(input);
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/screens/${encodeURIComponent(screenId)}/verify-live`;
    const res = await this.request(path, VerifyLiveResponseSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
    return VerifyLiveResponseSchema.parse(res);
  }
}

export const apiLivePreview = new LivePreviewClient();
/** @deprecated Use apiLivePreview instead */
export const livePreviewApi = apiLivePreview;
export default apiLivePreview;
