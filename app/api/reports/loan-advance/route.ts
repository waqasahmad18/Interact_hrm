import { NextRequest, NextResponse } from "next/server";
import {
  buildLoanAdvanceReport,
  currentPayrollMonth,
  processLoanAdvanceReport,
} from "@/lib/loan-advance-payroll-report";
import { resolveFinancialApproverContext } from "@/lib/financial-request-scope";

async function viewerMayUseReport(viewerId: string, adminViewer: boolean) {
  if (adminViewer) return true;
  const ctx = await resolveFinancialApproverContext(viewerId);
  return Boolean(ctx?.canViewInbox);
}

function viewerFrom(req: NextRequest, body?: Record<string, unknown>) {
  return (
    req.headers.get("x-hrm-employee-id") ||
    req.headers.get("x-employee-id") ||
    req.nextUrl.searchParams.get("viewerId") ||
    String(body?.viewerId || "")
  ).trim();
}

const ADMIN_LOGIN_IDS = new Set(["admin@interact.com", "interactadmin", "admin"]);

function isAdminViewer(req: NextRequest, body?: Record<string, unknown>) {
  const portal = String(
    req.headers.get("x-hrm-portal") || body?.portal || "",
  ).toLowerCase();
  const viewer = viewerFrom(req, body).toLowerCase();
  return portal === "admin" || ADMIN_LOGIN_IDS.has(viewer);
}

export async function GET(req: NextRequest) {
  try {
    const month =
      req.nextUrl.searchParams.get("month") || currentPayrollMonth();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json(
        { success: false, error: "month (YYYY-MM) required" },
        { status: 400 },
      );
    }
    const viewerId = viewerFrom(req);
    const adminViewer = isAdminViewer(req);
    if (!viewerId && !adminViewer) {
      return NextResponse.json(
        { success: false, error: "viewerId is required" },
        { status: 401 },
      );
    }
    if (!(await viewerMayUseReport(viewerId || "admin", adminViewer))) {
      return NextResponse.json(
        { success: false, error: "Not allowed" },
        { status: 403 },
      );
    }
    const report = await buildLoanAdvanceReport({
      month,
      viewerId: viewerId || "admin",
      adminViewer,
    });
    return NextResponse.json({
      success: true,
      month,
      rows: report.rows,
      pendingCount: report.pendingCount,
      processedCount: report.processedCount,
      canProcess: report.pendingCount > 0,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const month = String(body.month || currentPayrollMonth());
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json(
        { success: false, error: "month (YYYY-MM) required" },
        { status: 400 },
      );
    }
    const viewerId = viewerFrom(req, body);
    const adminViewer = isAdminViewer(req, body);
    if (!viewerId && !adminViewer) {
      return NextResponse.json(
        { success: false, error: "viewerId is required" },
        { status: 401 },
      );
    }
    if (!(await viewerMayUseReport(viewerId || "admin", adminViewer))) {
      return NextResponse.json(
        { success: false, error: "Not allowed" },
        { status: 403 },
      );
    }
    const result = await processLoanAdvanceReport({
      month,
      viewerId: viewerId || "admin",
      adminViewer,
    });
    const report = await buildLoanAdvanceReport({
      month,
      viewerId: viewerId || "admin",
      adminViewer,
    });
    return NextResponse.json({
      success: true,
      month,
      processed: result.processed,
      rows: report.rows,
      pendingCount: report.pendingCount,
      processedCount: report.processedCount,
      canProcess: report.pendingCount > 0,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
