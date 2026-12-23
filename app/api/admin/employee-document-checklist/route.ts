import { NextRequest, NextResponse } from "next/server";
import {
  loadEmployeeDocumentChecklist,
  resolveChecklistViewer,
} from "@/lib/employee-document-checklist";
import { insertDocumentReminders } from "@/lib/employee-document-reminders";

export async function GET(req: NextRequest) {
  try {
    const viewer = resolveChecklistViewer(req);
    if (!viewer) {
      return NextResponse.json(
        { success: false, error: "Viewer login required" },
        { status: 401 },
      );
    }
    const employees = await loadEmployeeDocumentChecklist(viewer);
    const departments = [
      ...new Set(
        employees
          .map((row) => (row.department || "").trim())
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b));
    return NextResponse.json({ success: true, employees, departments });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Failed to load checklist",
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const viewer = resolveChecklistViewer(req);
    if (!viewer) {
      return NextResponse.json(
        { success: false, error: "Viewer login required" },
        { status: 401 },
      );
    }
    const body = await req.json().catch(() => ({}));
    const requested = Array.isArray(body?.employeeIds)
      ? body.employeeIds.map((id: unknown) => Number(id)).filter((id: number) => id > 0)
      : [];
    if (!requested.length) {
      return NextResponse.json(
        { success: false, error: "Select at least one employee" },
        { status: 400 },
      );
    }

    const employees = await loadEmployeeDocumentChecklist(viewer);
    const allowed = new Map(employees.map((row) => [row.id, row]));
    const targets: number[] = [];
    for (const id of requested) {
      const row = allowed.get(id);
      if (!row) {
        return NextResponse.json(
          { success: false, error: "Out of scope for this employee" },
          { status: 403 },
        );
      }
      if (row.status !== "complete") targets.push(id);
    }

    const remindedBy = String(body?.actorLogin || viewer.actor).slice(0, 128);
    const sent = await insertDocumentReminders(targets, remindedBy);
    return NextResponse.json({
      success: true,
      sent,
      skippedComplete: requested.length - targets.length,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Reminder failed",
      },
      { status: 500 },
    );
  }
}
