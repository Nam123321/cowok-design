import {
  type AccountSessionState,
  AccountSessionStateSchema,
  AccountAutoDetectInputSchema,
  type AccountSignInInput,
  AccountSignInInputSchema,
  type AccountUpdateProfileInput,
  AccountUpdateProfileInputSchema,
  type DeleteAccountResponse,
  DeleteAccountResponseSchema,
} from "../lib/validations/account";
import { HarnessDaemonTransport } from "./harness-daemon-transport";

export class AccountApiClient extends HarnessDaemonTransport {
  getMe(): Promise<AccountSessionState> {
    return this.request("/api/account/me", AccountSessionStateSchema, { method: "GET" });
  }

  autoDetect(input?: { force?: boolean }): Promise<AccountSessionState> {
    const validated = AccountAutoDetectInputSchema.parse(input);
    return this.request("/api/account/auto-detect", AccountSessionStateSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  signIn(input: AccountSignInInput): Promise<AccountSessionState> {
    const validated = AccountSignInInputSchema.parse(input);
    return this.request("/api/account/sign-in", AccountSessionStateSchema, {
      method: "POST",
      body: JSON.stringify(validated),
    });
  }

  updateProfile(input: AccountUpdateProfileInput): Promise<AccountSessionState> {
    const validated = AccountUpdateProfileInputSchema.parse(input);
    return this.request("/api/account/me", AccountSessionStateSchema, {
      method: "PATCH",
      body: JSON.stringify(validated),
    });
  }

  signOut(): Promise<AccountSessionState> {
    return this.request("/api/account/sign-out", AccountSessionStateSchema, { method: "POST" });
  }

  deleteAccount(): Promise<DeleteAccountResponse> {
    return this.request("/api/account/me", DeleteAccountResponseSchema, { method: "DELETE" });
  }
}

export const apiAccount = new AccountApiClient();
