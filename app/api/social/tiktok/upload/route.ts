import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSocialToken, encryptSocialToken } from "@/lib/social/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type JsonRecord = Record<string, unknown>;
const MAX_VIDEO_SIZE = 4 * 1024 * 1024;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

function expiryDate(seconds: unknown, fallback: string | null = null) {
  return typeof seconds === "number" &&
    Number.isFinite(seconds) &&
    seconds > 0
    ? new Date(Date.now() + seconds * 1000).toISOString()
    : fallback;
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

async function readTikTokJson(response: Response, stage: string) {
  const payload: unknown = await response.json().catch(() => null);

  if (!isRecord(payload)) {
    throw new Error(`TikTok ${stage} returned an invalid response.`);
  }

  const apiError = payload.error;
  let code: string | null = null;
  let message: string | null = null;

  if (isRecord(apiError)) {
    code = typeof apiError.code === "string" ? apiError.code : null;
    message =
      typeof apiError.message === "string"
        ? apiError.message.slice(0, 200)
        : null;
  } else if (typeof apiError === "string" && apiError !== "ok") {
    code = apiError;
    message =
      typeof payload.error_description === "string"
        ? payload.error_description.slice(0, 200)
        : null;
  }

  if (!response.ok || (code && code !== "ok")) {
    throw new Error(
      `TikTok ${stage} failed (${response.status}): ${code || "api_error"} - ${message || "No details provided."}`
    );
  }

  return payload;
}

function detectVideoType(file: File, bytes: Uint8Array) {
  const isFtyp =
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70;

  const isWebm =
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3;

  const mime = file.type.toLowerCase();

  if (isWebm && mime === "video/webm") return "video/webm";
  if (isFtyp && mime === "video/quicktime") return "video/quicktime";
  if (isFtyp && (mime === "video/mp4" || !mime)) return "video/mp4";

  return null;
}

async function getAccessToken(
  admin: ReturnType<typeof createAdminClient>,
  account: {
    id: string;
    user_id: string;
    provider_account_id: string;
    access_token_encrypted: string;
    refresh_token_encrypted: string | null;
    token_expires_at: string | null;
    refresh_token_expires_at: string | null;
  }
) {
  const expiry = account.token_expires_at
    ? Date.parse(account.token_expires_at)
    : 0;

  if (expiry > Date.now() + 10 * 60 * 1000) {
    return decryptSocialToken(account.access_token_encrypted);
  }

  if (!account.refresh_token_encrypted) {
    throw new Error("TikTok authorization expired. Reconnect your account.");
  }

  const refreshExpiry = account.refresh_token_expires_at
    ? Date.parse(account.refresh_token_expires_at)
    : 0;

  if (refreshExpiry && refreshExpiry <= Date.now()) {
    throw new Error("TikTok refresh authorization expired. Reconnect your account.");
  }

  const form = new URLSearchParams({
    client_key: requiredEnv("TIKTOK_CLIENT_KEY"),
    client_secret: requiredEnv("TIKTOK_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: decryptSocialToken(account.refresh_token_encrypted),
  });

  const response = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
    },
    body: form.toString(),
    cache: "no-store",
    redirect: "error",
  });

  const payload = await readTikTokJson(response, "token refresh");
  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;

  if (
    typeof accessToken !== "string" ||
    !accessToken.length ||
    typeof refreshToken !== "string" ||
    !refreshToken.length
  ) {
    throw new Error("TikTok did not return valid refreshed tokens.");
  }

  if (
    typeof payload.open_id === "string" &&
    payload.open_id !== account.provider_account_id
  ) {
    throw new Error("TikTok refresh returned a different account.");
  }

  const { error } = await admin
    .from("social_accounts")
    .update({
      access_token_encrypted: encryptSocialToken(accessToken),
      refresh_token_encrypted: encryptSocialToken(refreshToken),
      token_expires_at: expiryDate(payload.expires_in),
      refresh_token_expires_at: expiryDate(
        payload.refresh_expires_in,
        account.refresh_token_expires_at
      ),
      scopes:
        typeof payload.scope === "string"
          ? payload.scope.split(",").map((scope) => scope.trim()).filter(Boolean)
          : undefined,
      updated_at: new Date().toISOString(),
    })
    .eq("id", account.id)
    .eq("user_id", account.user_id)
    .eq("provider", "tiktok");

  if (error) throw new Error("Could not save refreshed TikTok tokens.");

  return accessToken;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return jsonError("Please log in first.", 401);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Invalid video upload request.", 400);
  }

  const accountId = form.get("accountId");
  const file = form.get("file");

  if (typeof accountId !== "string" || !accountId.trim()) {
    return jsonError("Select a connected TikTok account.", 400);
  }

  if (!(file instanceof File)) {
    return jsonError("Choose a video file.", 400);
  }

  if (file.size === 0 || file.size > MAX_VIDEO_SIZE) {
    return jsonError("Videos must be larger than zero and no more than 4 MB.", 413);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = detectVideoType(file, bytes);

  if (!contentType) {
    return jsonError("Use a valid MP4, WebM, or MOV video file.", 415);
  }

  try {
    const admin = createAdminClient();

    const { data: account, error: accountError } = await admin
      .from("social_accounts")
      .select(
        "id,user_id,provider_account_id,access_token_encrypted,refresh_token_encrypted,token_expires_at,refresh_token_expires_at"
      )
      .eq("id", accountId)
      .eq("user_id", user.id)
      .eq("provider", "tiktok")
      .eq("status", "active")
      .maybeSingle();

    if (accountError || !account) {
      return jsonError("Active TikTok account not found.", 404);
    }

    const accessToken = await getAccessToken(admin, account);

    const initResponse = await fetch(
      "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
        },
        body: JSON.stringify({
          source_info: {
            source: "FILE_UPLOAD",
            video_size: file.size,
            chunk_size: file.size,
            total_chunk_count: 1,
          },
        }),
        cache: "no-store",
        redirect: "error",
      }
    );

    const initData = await readTikTokJson(initResponse, "upload initialization");
    const data = initData.data;

    if (
      !isRecord(data) ||
      typeof data.publish_id !== "string" ||
      typeof data.upload_url !== "string"
    ) {
      throw new Error("TikTok did not return an upload URL and publish ID.");
    }

    const uploadUrl = new URL(data.upload_url);

    if (
      uploadUrl.protocol !== "https:" ||
      !uploadUrl.hostname.endsWith(".tiktokapis.com")
    ) {
      throw new Error("TikTok returned an invalid upload destination.");
    }

    const uploadResponse = await fetch(uploadUrl.toString(), {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(file.size),
        "Content-Range": `bytes 0-${file.size - 1}/${file.size}`,
      },
      body: bytes,
      cache: "no-store",
      redirect: "error",
    });

    if (uploadResponse.status !== 201) {
      throw new Error(
        `TikTok file transfer failed with HTTP ${uploadResponse.status}.`
      );
    }

    let status = "PROCESSING_UPLOAD";

    try {
      const statusResponse = await fetch(
        "https://open.tiktokapis.com/v2/post/publish/status/fetch/",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json; charset=UTF-8",
          },
          body: JSON.stringify({ publish_id: data.publish_id }),
          cache: "no-store",
          redirect: "error",
        }
      );

      const statusData = await readTikTokJson(statusResponse, "upload status");
      if (isRecord(statusData.data) && typeof statusData.data.status === "string") {
        status = statusData.data.status;
      }
    } catch {
      // The file transfer succeeded; status processing can be checked later.
    }

    const message =
      status === "SEND_TO_USER_INBOX"
        ? "TikTok draft is in your inbox. Open TikTok to finish and publish it."
        : "Video transferred to TikTok. It is processing; check your TikTok inbox shortly.";

    return NextResponse.json(
      {
        ok: true,
        publishId: data.publish_id,
        status,
        message,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "TikTok upload failed.";

    console.error("[tiktok-upload] failed:", message);

    return jsonError(message.slice(0, 300), 502);
  }
}