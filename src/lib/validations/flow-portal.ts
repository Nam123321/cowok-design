// @story 05.5
import { z } from "zod";

const MAX_PORTAL_TITLE_LEN = 80;

export const FlowPortalSummarySchema = z.object({
  portalKey: z.string().min(1),
  title: z.string().min(1),
  graphId: z.string().min(1),
  nodeCount: z.number().int().nonnegative().default(0),
});
export type FlowPortalSummary = z.infer<typeof FlowPortalSummarySchema>;

export const CreateFlowPortalPayloadSchema = z.object({
  portalKey: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/, "portalKey must be 1..48 lowercase alphanumeric/-/_ chars")
    .refine((v) => v !== "all", "portalKey cannot be 'all'"),
  title: z.string().trim().min(1).max(MAX_PORTAL_TITLE_LEN),
  sessionId: z.string().trim().min(1).max(128).optional(),
});
export type CreateFlowPortalInput = z.input<typeof CreateFlowPortalPayloadSchema>;

export const CreateFlowPortalResponseDTOSchema = FlowPortalSummarySchema;
