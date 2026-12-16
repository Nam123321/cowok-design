// @story 17.3
// @implements Zod Contracts for Project Inputs Vault (.cowok-design/inputs/)
import { z } from "zod";
import { ProjectInputUploadDataSchema, SafeJsIntegerSchema } from "./harness-daemon";

const MAX_IMPORT_FOLDER_PATH_LEN = 2048;

export {
  ProjectInputUploadDataSchema,
  ProjectInputUploadEnvelopeSchema,
  ProjectInputUploadInputSchema,
  type ProjectInputUploadData,
  type ProjectInputUploadInput,
} from "./harness-daemon";

export const ProjectInputFileItemSchema = z.object({
  fileName: z.string(),
  relPath: z.string(),
  sizeBytes: SafeJsIntegerSchema,
  updatedAt: SafeJsIntegerSchema,
  mimeType: z.string(),
  isTextPreviewable: z.boolean(),
});
export type ProjectInputFileItem = z.infer<typeof ProjectInputFileItemSchema>;

export const ProjectInputListEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.object({
    files: z.array(ProjectInputFileItemSchema),
  }),
  requestId: z.string(),
});

export const ProjectInputReadDataSchema = z.object({
  fileName: z.string(),
  relPath: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string(),
  isTextPreviewable: z.boolean(),
  contentText: z.string().nullable().optional(),
  contentBase64: z.string().nullable().optional(),
});
export type ProjectInputReadData = z.infer<typeof ProjectInputReadDataSchema>;

export const ProjectInputReadEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: ProjectInputReadDataSchema,
  requestId: z.string(),
});

export const ProjectInputImportFolderInputSchema = z.object({
  folderPath: z.string().trim().min(1).max(MAX_IMPORT_FOLDER_PATH_LEN),
});
export type ProjectInputImportFolderInput = z.infer<typeof ProjectInputImportFolderInputSchema>;

export const ProjectInputImportFolderDataSchema = z.object({
  folderName: z.string(),
  imported: z.array(ProjectInputUploadDataSchema),
  skippedCount: z.number().int().nonnegative(),
});
export type ProjectInputImportFolderData = z.infer<typeof ProjectInputImportFolderDataSchema>;

export const ProjectInputImportFolderEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: ProjectInputImportFolderDataSchema,
  requestId: z.string(),
});

export const ProjectInputDeleteEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.object({
    deleted: z.boolean(),
    fileName: z.string(),
  }),
  requestId: z.string(),
});
