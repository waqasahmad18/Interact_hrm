import { NextRequest, NextResponse } from "next/server";
import { isAdminLoginId } from "@/lib/admin-settings";
import {
  ensureNetworkAdminJob,
  listApplications,
  listJobOpenings,
  updateApplicationMatchStatus,
  viewerRecruitmentAccess,
} from "@/lib/recruitment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function viewerIdFrom(req: NextRequest, body?: Record<string, unknown>): string {
  return String(
    body?.viewerId ??
      body?.viewer_id ??
      req.nextUrl.searchParams.get("viewerId") ??
      req.headers.get("x-employee-id") ??
      req.headers.get("x-hrm-employee-id") ??
      "",
  ).trim();
}

function isAdminPortalRequest(
  req: NextRequest,
  body?: Record<string, unknown>,
): boolean {
  if (req.headers.get("x-hrm-portal") === "admin") return true;
  const loginId = String(
    body?.loginId ??
      req.nextUrl.searchParams.get("loginId") ??
      req.headers.get("x-hrm-login-id") ??
      "",
  ).trim();
  return Boolean(loginId && isAdminLoginId(loginId));
}

export async function GET(req: NextRequest) {
  try {
    const viewerId = viewerIdFrom(req);
    const access = await viewerRecruitmentAccess(viewerId, {
      isAdminPortal: isAdminPortalRequest(req),
    });
    if (!access.ok) {
      return NextResponse.json(
        { success: false, error: access.error || "Forbidden" },
        { status: 403 },
      );
    }

    // Ensure Phase-1 seed job exists for Interact Global.
    await ensureNetworkAdminJob();

    const { searchParams } = req.nextUrl;
    const view = String(searchParams.get("view") || "overview").toLowerCase();
    const jobId = Number(searchParams.get("job_id") || 0) || undefined;
    const matchStatus = String(searchParams.get("match_status") || "").trim();
    const q = String(searchParams.get("q") || "").trim();

    const jobs = await listJobOpenings();
    if (view === "jobs") {
      return NextResponse.json({
        success: true,
        jobs,
        canManage: access.canManage,
      });
    }

    const applications = await listApplications({
      jobId,
      matchStatus: matchStatus || undefined,
      q: q || undefined,
      limit: 150,
    });

    const summary = {
      jobs_open: jobs.filter((j) => j.status === "open").length,
      applications: applications.length,
      best_match: applications.filter((a) => a.match_status === "best_match")
        .length,
      discarded: applications.filter((a) => a.match_status === "discarded")
        .length,
    };

    return NextResponse.json({
      success: true,
      jobs,
      applications,
      summary,
      canManage: access.canManage,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Failed to load recruitment";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const viewerId = viewerIdFrom(req, body);
    const access = await viewerRecruitmentAccess(viewerId, {
      isAdminPortal: isAdminPortalRequest(req, body),
    });
    if (!access.ok || !access.canManage) {
      return NextResponse.json(
        { success: false, error: access.error || "Manage permission required" },
        { status: 403 },
      );
    }

    const id = Number(body.id || body.application_id || 0);
    const matchStatus = String(body.match_status || "").trim();
    if (!id || !["best_match", "discarded"].includes(matchStatus)) {
      return NextResponse.json(
        { success: false, error: "id and match_status (best_match|discarded) required" },
        { status: 400 },
      );
    }
    const ok = await updateApplicationMatchStatus(id, matchStatus);
    if (!ok) {
      return NextResponse.json(
        { success: false, error: "Application not found" },
        { status: 404 },
      );
    }
    return NextResponse.json({ success: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Update failed";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
