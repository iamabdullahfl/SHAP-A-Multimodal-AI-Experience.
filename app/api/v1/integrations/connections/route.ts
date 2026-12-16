import { NextResponse } from "next/server";
import { providerReadiness } from "@/lib/server/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  // Only boolean readiness and setup metadata are returned. Secret values never leave the server.
  return NextResponse.json({ items: providerReadiness() }, { headers: { "Cache-Control": "no-store" } });
}
