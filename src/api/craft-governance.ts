// @story 16.4
// @implements AC-01, AC-02, AC-03 (3-Tier Governance & Craft Lesson Library API Client with Runtime Zod Validation)
import { SkillCatalogEnvelopeSchema, type SkillCatalogEnvelope } from "../lib/validations/ai-harness";
import {
  CraftLessonDetailEnvelopeSchema,
  CraftLessonsEnvelopeSchema,
  type CraftLessonDetailEnvelope,
  type CraftLessonsEnvelope,
} from "../lib/validations/plugin-center";
import { HarnessDaemonTransport } from "./harness-daemon-transport";

export class CraftGovernanceClient extends HarnessDaemonTransport {
  async getSkillsCatalog(opts?: {
    q?: string;
    projectId?: string;
    includeDiagramPack?: boolean;
    includeSceneviewWeb?: boolean;
  }): Promise<SkillCatalogEnvelope> {
    const params = new URLSearchParams();
    if (opts?.q?.trim()) params.set("q", opts.q.trim());
    if (opts?.projectId?.trim()) params.set("projectId", opts.projectId.trim());
    if (opts?.includeDiagramPack) params.set("includeDiagramPack", "true");
    if (opts?.includeSceneviewWeb) params.set("includeSceneviewWeb", "true");
    const qs = params.toString();
    const target = qs ? `/api/v1/skills/catalog?${qs}` : "/api/v1/skills/catalog";
    const res = await this.request(target, SkillCatalogEnvelopeSchema, { method: "GET" });
    return SkillCatalogEnvelopeSchema.parse(res);
  }

  async getCraftLessons(opts?: {
    stageAffinity?: string;
    q?: string;
  }): Promise<CraftLessonsEnvelope> {
    const params = new URLSearchParams();
    if (opts?.stageAffinity?.trim()) params.set("stageAffinity", opts.stageAffinity.trim());
    if (opts?.q?.trim()) params.set("q", opts.q.trim());
    const qs = params.toString();
    const target = qs ? `/api/v1/craft/lessons?${qs}` : "/api/v1/craft/lessons";
    const res = await this.request(target, CraftLessonsEnvelopeSchema, { method: "GET" });
    return CraftLessonsEnvelopeSchema.parse(res);
  }

  async getCraftLessonDetail(slug: string): Promise<CraftLessonDetailEnvelope> {
    const target = `/api/v1/craft/lessons/${encodeURIComponent(slug.trim())}`;
    const res = await this.request(target, CraftLessonDetailEnvelopeSchema, { method: "GET" });
    return CraftLessonDetailEnvelopeSchema.parse(res);
  }
}

export const apiCraftGovernance = new CraftGovernanceClient();
