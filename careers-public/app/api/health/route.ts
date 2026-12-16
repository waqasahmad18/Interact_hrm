import { NextRequest, NextResponse } from "next/server";
import { requireInboxKey } from "@/lib/auth";
import { listApplications } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireInboxKey(req);
  if (denied) return denied;
  const apps = await listApplications(50);
  return NextResponse.json({
    ok: true,
    pending: apps.length,
    store: process.env.BLOB_READ_WRITE_TOKEN ? "vercel-blob" : "local",
    version: "1.0.0",
  });
}
