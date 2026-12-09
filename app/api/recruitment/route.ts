import { NextRequest, NextResponse } from "next/server";
import { isAdminLoginId } from "@/lib/admin-settings";
import { googleRecruitmentCredsStatus } from "@/lib/google-recruitment-forms";
import {
  ensureGoogleFormForJob,
  ensureNetworkAdminJob,
  getJobById,
  listApplications,
  listJobOpenings,
  syncGoogleFormApplications,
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

    const google = googleRecruitmentCredsStatus();
    return NextResponse.json({
      success: true,
      jobs,
      applications,
      summary,
      canManage: access.canManage,
      googleConfigured: google.configured,
      googleError: google.configured ? null : google.error || null,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Failed to load recruitment";
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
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

    const action = String(body.action || "").trim();
    const jobId = Number(body.job_id || 0);
    if (!jobId) {
      return NextResponse.json(
        { success: false, error: "job_id required" },
        { status: 400 },
      );
    }
    const job = await getJobById(jobId);
    if (!job) {
      return NextResponse.json(
        { success: false, error: "Job not found" },
        { status: 404 },
      );
    }

    if (action === "create_google_form") {
      const result = await ensureGoogleFormForJob(job);
      if (result.error && !result.job.google_form_url) {
        return NextResponse.json(
          { success: false, error: result.error },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true,
        created: result.created,
        job: result.job,
        google_form_url: result.job.google_form_url,
      });
    }

    if (action === "sync_google_form") {
      let working = job;
      if (!working.google_form_id) {
        const created = await ensureGoogleFormForJob(job);
        if (created.error && !created.job.google_form_id) {
          return NextResponse.json(
            { success: false, error: created.error },
            { status: 400 },
          );
        }
        working = created.job;
      }
      const sync = await syncGoogleFormApplications(working);
      if (sync.error) {
        return NextResponse.json(
          { success: false, error: sync.error },
          { status: 400 },
        );
      }
      return NextResponse.json({
        success: true,
        imported: sync.imported,
        skipped: sync.skipped,
        google_form_url: working.google_form_url,
      });
    }

    return NextResponse.json(
      { success: false, error: "Unknown action" },
      { status: 400 },
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Action failed";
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
