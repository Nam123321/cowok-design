import { z } from "zod";

export const LocalAccountDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  email: z.string(),
  displayName: z.string(),
  salutation: z.string().default(""),
  workspaceRole: z.string(),
  authProvider: z.string(),
  signedIn: z.boolean(),
  lastSignedInAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const AccountSessionStateSchema = z.object({
  signedIn: z.boolean(),
  hasRegisteredAccount: z.boolean(),
  account: LocalAccountDtoSchema.nullable(),
});

export const AccountSignInInputSchema = z
  .object({
    email: z.string().trim().max(160).optional().default(""),
    displayName: z.string().trim().max(120).optional().default(""),
    salutation: z.string().trim().max(40).optional().default(""),
    workspaceRole: z.string().trim().max(64).optional(),
  })
  .refine((v) => v.displayName.length > 0 || v.email.length > 0, {
    message: "displayName or email is required",
  });

export const AccountUpdateProfileInputSchema = z.object({
  email: z.string().trim().max(160).optional(),
  displayName: z.string().trim().min(1).max(120).optional(),
  salutation: z.string().trim().max(40).optional(),
  workspaceRole: z.string().trim().min(1).max(64).optional(),
});

export const AccountSignOutInputSchema = z.object({}).strict().optional();

export const AccountAutoDetectInputSchema = z
  .object({
    force: z.boolean().optional().default(false),
  })
  .optional()
  .default({ force: false });

export const DeleteAccountResponseSchema = z.object({
  deleted: z.boolean(),
  signedIn: z.boolean(),
  hasRegisteredAccount: z.boolean(),
  account: LocalAccountDtoSchema.nullable(),
});

export type LocalAccountDto = z.infer<typeof LocalAccountDtoSchema>;
export type AccountSessionState = z.infer<typeof AccountSessionStateSchema>;
export type AccountSignInInput = z.input<typeof AccountSignInInputSchema>;
export type AccountUpdateProfileInput = z.input<typeof AccountUpdateProfileInputSchema>;
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
