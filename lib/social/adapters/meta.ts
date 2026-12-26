import "server-only";

import type { VerifyResult } from "@/lib/social/adapters/types";

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type MetaFailure = {
  httpStatus: number;
  code: number | null;
  subcode: number | null;
  message: string | null;
};

export type MetaResult =
  | { ok: true; data: JsonRecord }
  | { ok: false; failure: MetaFailure };

export function metaApiVersion(): string {
  const version = process.env.META_GRAPH_API_VERSION?.trim();

  if (!version || !/^v\d+\.\d+$/.test(version)) {
    throw new Error("META_GRAPH_API_VERSION is not configured correctly.");
  }

  return version;
}

// GET request to the Meta Graph API. Never logs or returns the token or response body.
export async function metaGet(
  url: URL,
  accessToken: string
): Promise<MetaResult> {
  const target = new URL(url.toString());
  target.searchParams.set("access_token", accessToken);

  const response = await fetch(target.toString(), {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    headers: { Accept: "application/json" },
  });

  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload) || !response.ok || payload.error) {
    const error =
      isRecord(payload) && isRecord(payload.error) ? payload.error : null;

    return {
      ok: false,
      failure: {
        httpStatus: response.status,
        code: error && typeof error.code === "number" ? error.code : null,
        subcode:
          error && typeof error.error_subcode === "number"
            ? error.error_subcode
            : null,
        message:
          error && typeof error.message === "string"
            ? error.message.slice(0, 150)
            : null,
      },
    };
  }

  return { ok: true, data: payload };
}

export function metaFailureResult(
  label: string,
  failure: MetaFailure
): VerifyResult {
  if (
    failure.code === 190 ||
    failure.code === 102 ||
    failure.httpStatus === 401
  ) {
    return {
      ok: false,
      status: "expired",
      message: `${label} authorization expired or was revoked. Reconnect your account.`,
    };
  }

  return {
    ok: false,
    status: "error",
    message: `${label} verification failed (code ${failure.code ?? failure.httpStatus}).`,
  };
}