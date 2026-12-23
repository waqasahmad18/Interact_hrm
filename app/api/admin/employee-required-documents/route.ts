import { NextRequest, NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { pool } from "@/lib/db";
import {
  REQUIRED_DOC_TYPE_SET,
  checklistProgress,
  ensureRequiredDocumentsTable,
  loadRequiredDocumentChecklist,
} from "@/lib/employee-required-documents";
import {
  employeeInViewerScope,
  viewerIdFromChecklistRequest,
} from "@/lib/employee-document-checklist";

export async function PATCH(req: NextRequest) {
  try {
    const viewerId = viewerIdFromChecklistRequest(req);
    if (!viewerId) {
      return NextResponse.json(
        { success: false, error: "Viewer login required" },
        { status: 401 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const employeeId = Number(body?.employeeId);
    const docType = String(body?.docType || "").trim();
    const action = String(body?.action || "").trim();
    const note = String(body?.note || "").trim().slice(0, 500);
    const actorLogin = String(body?.actorLogin || viewerId).slice(0, 128);

    if (!Number.isFinite(employeeId) || employeeId <= 0 || !docType) {
      return NextResponse.json(
        { success: false, error: "employeeId and docType are required" },
        { status: 400 },
      );
    }
    if (!REQUIRED_DOC_TYPE_SET.has(docType)) {
      return NextResponse.json(
        { success: false, error: "Unknown document type" },
        { status: 400 },
      );
    }
    if (action !== "approve" && action !== "reject") {
      return NextResponse.json(
        { success: false, error: "action must be approve or reject" },
        { status: 400 },
      );
    }
    if (action === "reject" && !note) {
      return NextResponse.json(
        { success: false, error: "Please enter a reason the employee will see" },
        { status: 400 },
      );
    }

    const inScope = await employeeInViewerScope(viewerId, employeeId);
    if (!inScope) {
      return NextResponse.json(
        { success: false, error: "Out of scope for this employee" },
        { status: 403 },
      );
    }

    await ensureRequiredDocumentsTable();
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT r.id, r.status, r.document_id, d.deleted_at
       FROM hrm_employee_required_documents r
       LEFT JOIN hrm_employee_documents d ON d.id = r.document_id
       WHERE r.employee_id = ? AND r.doc_type = ?
       LIMIT 1`,
      [employeeId, docType],
    );
    const row = rows[0];
    const hasFile = row?.document_id != null && row?.deleted_at == null;
    if (!hasFile) {
      return NextResponse.json(
        { success: false, error: "No uploaded file to review" },
        { status: 404 },
      );
    }

    const current = String(row.status || "submitted");
    if (action === "approve" && current !== "submitted") {
      return NextResponse.json(
        {
          success: false,
          error:
            current === "approved"
              ? "This document is already approved."
              : "Only a submitted document can be approved.",
        },
        { status: 409 },
      );
    }

    const nextStatus = action === "approve" ? "approved" : "rejected";
    await pool.execute(
      `UPDATE hrm_employee_required_documents
       SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW()
       WHERE id = ?`,
      [nextStatus, action === "reject" ? note : null, actorLogin, Number(row.id)],
    );

    const documents = await loadRequiredDocumentChecklist(employeeId);
    return NextResponse.json({
      success: true,
      documents,
      ...checklistProgress(documents),
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Review failed",
      },
      { status: 500 },
    );
  }
}
