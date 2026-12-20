import type { SocialAccountRow } from "@/lib/social/accounts";

export type VerifyResult =
  | { ok: true }
  | { ok: false; status: "expired" | "revoked" | "error"; message: string };

export type SocialAdapter = {
  provider: string;
  verify(account: SocialAccountRow): Promise<VerifyResult>;
};

// Thrown when stored authorization can no longer be refreshed and the user must reconnect.
export class ReconnectRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReconnectRequiredError";
  }
}