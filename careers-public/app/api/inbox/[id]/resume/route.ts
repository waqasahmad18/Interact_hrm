import { NextRequest, NextResponse } from "next/server";
import { requireInboxKey } from "@/lib/auth";
import { readResume } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const denied = requireInboxKey(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const file = await readResume(String(id || "").trim());
  if (!file) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(file.buffer), {
    status: 200,
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.fileName.replace(/"/g, "")}"`,
      "cache-control": "no-store",
    },
  });
}
