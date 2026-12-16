import { NextResponse } from "next/server";
import { getCurrentSession } from "@/lib/server/auth";
import { logDatabaseError } from "@/lib/server/db-diagnostics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) return NextResponse.json({ authenticated: false, message: "Sign in to access this workspace." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ authenticated: true, ...session }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logDatabaseError("GET /api/v1/auth/session", error);
    return NextResponse.json({ message: "Session verification is temporarily unavailable.", code: "SESSION_UNAVAILABLE" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
