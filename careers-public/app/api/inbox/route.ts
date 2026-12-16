import { NextRequest, NextResponse } from "next/server";
import { requireInboxKey } from "@/lib/auth";
import { listApplications } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = requireInboxKey(req);
  if (denied) return denied;

  const limit = Math.min(
    50,
    Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 20) || 20),
  );
  const applications = await listApplications(limit);
  const origin = req.nextUrl.origin;
  return NextResponse.json({
    success: true,
    count: applications.length,
    applications: applications.map((a) => ({
      ...a,
      resume_download_path: a.has_resume
        ? `${origin}/api/inbox/${a.id}/resume`
        : null,
    })),
  });
}
