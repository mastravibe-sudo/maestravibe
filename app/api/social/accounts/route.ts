import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  const admin = createAdminClient();

  const { data, error } = await admin
    .from("social_accounts")
    .select(
      "id,provider,account_name,username,avatar_url,status,connected_at"
    )
    .eq("user_id", user.id)
    .order("connected_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Could not load connected social accounts." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { accounts: data ?? [] },
    { headers: { "Cache-Control": "no-store" } }
  );
}