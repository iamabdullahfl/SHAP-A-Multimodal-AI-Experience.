import { NextResponse } from "next/server";
import { checkDatabase } from "@/lib/server/db";
import { environmentReadiness } from "@/lib/server/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const database = await checkDatabase();
  const readiness = environmentReadiness();
  return NextResponse.json({
    status: database.reachable ? "ok" : "degraded",
    service: "shap-next",
    checks: {
      database: database.reachable ? "connected" : database.configured ? "unreachable" : "not_configured",
      storage: readiness.storage,
      queue: "requires_preview_delivery_test",
    },
    timestamp: new Date().toISOString(),
  }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
