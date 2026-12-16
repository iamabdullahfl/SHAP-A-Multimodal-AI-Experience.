import { NextResponse } from "next/server";
import { checkDatabase } from "@/lib/server/db";
import { environmentReadiness } from "@/lib/server/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [database, environment] = await Promise.all([checkDatabase(), Promise.resolve(environmentReadiness())]);
  return NextResponse.json({
    status: database.reachable ? "ready" : "setup_required",
    database: { configured: database.configured, reachable: database.reachable, database_name: database.database },
    providers: environment.providers,
    storage_configured: environment.storage === "configured",
    storage_status: environment.storage,
    queue_status: environment.queues,
    note: "Queue trigger readiness requires a real Vercel Preview publish-and-consume test; configuration cannot be inferred from environment variables.",
  }, { headers: { "Cache-Control": "no-store" } });
}
