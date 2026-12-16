import { NextRequest, NextResponse } from "next/server";
import { requireInboxKey } from "@/lib/auth";
import { deleteApplications } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = requireInboxKey(req);
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as { ids?: string[] };
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (!ids.length) {
    return NextResponse.json({ success: true, deleted: 0 });
  }
  const deleted = await deleteApplications(ids);
  return NextResponse.json({ success: true, deleted });
}
