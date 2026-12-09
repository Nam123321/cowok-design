// @story 15.1
// @implements Wave 1B Workbench Persistence Zod Contracts (Standalone Sessions, Workspace Tabs, Chart Drafts)
import { z } from "zod";

const MAX_SESSION_ID_LEN = 128;
const MAX_SESSION_TITLE_LEN = 200;
const MAX_TAB_ID_LEN = 128;
const MAX_TAB_TITLE_LEN = 200;
const MAX_TAB_ICON_LEN = 64;
const MAX_TAB_FILEPATH_LEN = 512;
const MAX_WORKSPACE_TABS = 64;
const MAX_DRAFT_KEY_LEN = 128;

export const ChatSessionEntryKindSchema = z.enum(["fe-dag", "presentation"]);
export type ChatSessionEntryKind = z.infer<typeof ChatSessionEntryKindSchema>;

export const ChatSessionScopeSchema = z.enum(["standalone", "project"]);
export type ChatSessionScope = z.infer<typeof ChatSessionScopeSchema>;

export const StandaloneChatSessionDtoSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  entryKind: ChatSessionEntryKindSchema.default("fe-dag"),
  sessionScope: ChatSessionScopeSchema.default("standalone"),
  isPinned: z.boolean(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type StandaloneChatSessionDto = z.infer<typeof StandaloneChatSessionDtoSchema>;

export const ListStandaloneChatSessionsResponseSchema = z.object({
  sessions: z.array(StandaloneChatSessionDtoSchema),
});
export type ListStandaloneChatSessionsResponse = z.infer<
  typeof ListStandaloneChatSessionsResponseSchema
>;

export const CreateStandaloneChatSessionRequestSchema = z.object({
  id: z.string().trim().min(1).max(MAX_SESSION_ID_LEN).optional(),
  title: z.string().trim().min(1).max(MAX_SESSION_TITLE_LEN),
  entryKind: ChatSessionEntryKindSchema.optional(),
  isPinned: z.boolean().optional(),
});
export type CreateStandaloneChatSessionRequest = z.infer<
  typeof CreateStandaloneChatSessionRequestSchema
>;

export const PatchChatSessionRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_SESSION_TITLE_LEN).optional(),
    isPinned: z.boolean().optional(),
  })
  .refine((value) => value.title !== undefined || value.isPinned !== undefined, {
    message: "At least one of title or isPinned must be provided",
  });
export type PatchChatSessionRequest = z.infer<typeof PatchChatSessionRequestSchema>;

export const DeleteChatSessionResponseSchema = z.object({
  id: z.string().min(1),
  deleted: z.literal(true),
});
export type DeleteChatSessionResponse = z.infer<typeof DeleteChatSessionResponseSchema>;

export const WorkspaceCanvasTabItemSchema = z.object({
  id: z.string().trim().min(1).max(MAX_TAB_ID_LEN),
  title: z.string().trim().min(1).max(MAX_TAB_TITLE_LEN),
  iconName: z.string().trim().min(1).max(MAX_TAB_ICON_LEN).default("layers"),
  format: z.enum(["dag", "slide-cms", "md", "assets", "code"]),
  defaultLens: z.enum(["userflow", "slide-cms"]).optional(),
  filePath: z.string().max(MAX_TAB_FILEPATH_LEN).optional(),
  isClosable: z.boolean().optional(),
  capsuleId: z.string().max(MAX_TAB_ID_LEN).optional(),
  deliverableKind: z.enum(["app", "website", "deck"]).optional(),
  deckId: z.string().max(MAX_TAB_ID_LEN).optional(),
  blueprintRelpath: z.string().max(MAX_TAB_FILEPATH_LEN).optional(),
  markdownContent: z.string().optional(),
});
export type WorkspaceCanvasTabItem = z.infer<typeof WorkspaceCanvasTabItemSchema>;

export const WorkspaceTabsResponseSchema = z.object({
  projectId: z.string().min(1),
  tabs: z.array(WorkspaceCanvasTabItemSchema),
  activeTabId: z.string(),
  revision: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type WorkspaceTabsResponse = z.infer<typeof WorkspaceTabsResponseSchema>;

export const PutWorkspaceTabsRequestSchema = z.object({
  tabs: z.array(WorkspaceCanvasTabItemSchema).max(MAX_WORKSPACE_TABS),
  activeTabId: z.string().max(MAX_TAB_ID_LEN).default(""),
});
export type PutWorkspaceTabsRequest = z.infer<typeof PutWorkspaceTabsRequestSchema>;

export const ChartDraftKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_DRAFT_KEY_LEN)
  .regex(/^[A-Za-z0-9._:-]+$/, "Chart draft key must use alphanumeric, dot, colon, underscore, or hyphen characters");

export const ChartDraftPayloadSchema = z.union([
  z.record(z.unknown()),
  z.array(z.unknown()),
]);
export type ChartDraftPayload = z.infer<typeof ChartDraftPayloadSchema>;

export const ChartDraftRecordSchema = z.object({
  projectId: z.string().min(1),
  draftKey: z.string().min(1),
  payload: ChartDraftPayloadSchema,
  revision: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ChartDraftRecord = z.infer<typeof ChartDraftRecordSchema>;

export const GetChartDraftResponseSchema = z.object({
  projectId: z.string().min(1),
  draftKey: z.string().min(1),
  draft: ChartDraftRecordSchema.nullable(),
});
export type GetChartDraftResponse = z.infer<typeof GetChartDraftResponseSchema>;

export const PutChartDraftRequestSchema = z.object({
  payload: ChartDraftPayloadSchema,
  expectedRevision: z.number().int().nonnegative().optional(),
});
export type PutChartDraftRequest = z.infer<typeof PutChartDraftRequestSchema>;

export const PutChartDraftResponseSchema = z.object({
  projectId: z.string().min(1),
  draftKey: z.string().min(1),
  draft: ChartDraftRecordSchema,
});
export type PutChartDraftResponse = z.infer<typeof PutChartDraftResponseSchema>;
