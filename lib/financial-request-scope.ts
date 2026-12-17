import "server-only";
import { query } from "@/lib/db";
import {
  loadDeptHeadViewer,
  chipOwnedByHead,
} from "@/lib/dept-heads";
import { listDirectReportIds } from "@/lib/employee-hierarchy-table";
import { isManagerOrgRole, isCeoOrgRole } from "@/lib/org-role";
import { isHrDepartment } from "@/lib/access-control/hr-access";

export type FinancialApproverContext = {
  viewerId: string;
  /** Can open the Requests table (CEO / HR / company admin path). */
  canViewInbox: boolean;
  /** Only hierarchy dept-head CEO may Approve/Reject. HR cannot. */
  canApprove: boolean;
  /**
   * VIEW filter: null = company-wide (HR register / unmapped BOD).
   * Set = hierarchy only (mapped Joe/Max/Mubeen — like Ticket Inbox).
   */
  allowedEmployeeIds: Set<string> | null;
  /**
   * APPROVE filter: null = may approve any visible row (unmapped BOD/CEO).
   * Set = owned chips + direct reports only.
   */
  approveEmployeeIds: Set<string> | null;
  isDeptHeadCeo: boolean;
  isHrViewer: boolean;
  isManager: boolean;
  ownedChips: string[];
  viewerName: string;
};

/** Employees in owned dept chips + direct reports (Ticket Inbox-style). */
async function buildHierarchyIds(
  viewerId: string,
  headHint: string,
): Promise<Set<string>> {
  const [rows]: any = await query(
    `SELECT e.id, d.name AS department_name
     FROM hrm_employees e
     LEFT JOIN departments d ON e.department_id = d.id
     WHERE e.status IS NULL OR e.status IN ('enabled','active','Enabled','Active')`,
  );
  const allowed = new Set<string>();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (chipOwnedByHead(r.department_name, headHint)) {
      allowed.add(String(r.id));
    }
  }
  for (const id of await listDirectReportIds(viewerId)) {
    allowed.add(String(id));
  }
  allowed.add(viewerId);
  return allowed;
}

/**
 * Loan/Advance Requests visibility + approve rights.
 * Mapped CEOs: view + approve only own hierarchy (dept chips + direct reports).
 * HR: company-wide view, no approve.
 */
export async function resolveFinancialApproverContext(
  viewerId: string | null | undefined,
): Promise<FinancialApproverContext | null> {
  const vid = String(viewerId || "").trim();
  if (!vid || !/^\d+$/.test(vid)) return null;

  const [empRows]: any = await query(
    `SELECT e.id, e.first_name, e.last_name, e.role, d.name AS department_name
     FROM hrm_employees e
     LEFT JOIN departments d ON e.department_id = d.id
     WHERE e.id = ?
     LIMIT 1`,
    [Number(vid)],
  );
  const emp = Array.isArray(empRows) ? empRows[0] : null;
  if (!emp) return null;

  const viewerName =
    `${String(emp.first_name || "").trim()} ${String(emp.last_name || "").trim()}`.trim() ||
    `Employee ${vid}`;
  const head = await loadDeptHeadViewer(vid);
  const isManager = isManagerOrgRole(emp.role);
  const isCeoRole = isCeoOrgRole(emp.role);
  const isHrViewer = isHrDepartment(emp.department_name);

  // Mapped CEO (Mubeen / Max / Joe): hierarchy only — view + approve.
  if (head?.headHint && (head.ownedChips?.length || 0) > 0) {
    const hierarchyIds = await buildHierarchyIds(vid, head.headHint);
    return {
      viewerId: vid,
      canViewInbox: true,
      canApprove: true,
      allowedEmployeeIds: hierarchyIds,
      approveEmployeeIds: hierarchyIds,
      isDeptHeadCeo: true,
      isHrViewer,
      isManager,
      ownedChips: head.ownedChips,
      viewerName,
    };
  }

  // Generic BOD/CEO role without name map: company-wide view + approve.
  if (isCeoRole) {
    return {
      viewerId: vid,
      canViewInbox: true,
      canApprove: true,
      allowedEmployeeIds: null,
      approveEmployeeIds: null,
      isDeptHeadCeo: true,
      isHrViewer,
      isManager,
      ownedChips: [],
      viewerName,
    };
  }

  // HR staff: company-wide view, NO approve (hierarchy CEO only).
  if (isHrViewer) {
    return {
      viewerId: vid,
      canViewInbox: true,
      canApprove: false,
      allowedEmployeeIds: null,
      approveEmployeeIds: new Set(),
      isDeptHeadCeo: false,
      isHrViewer: true,
      isManager,
      ownedChips: [],
      viewerName,
    };
  }

  // Other managers / officers: no Requests inbox (own New Request only).
  return {
    viewerId: vid,
    canViewInbox: false,
    canApprove: false,
    allowedEmployeeIds: new Set([vid]),
    approveEmployeeIds: new Set(),
    isDeptHeadCeo: false,
    isHrViewer: false,
    isManager,
    ownedChips: [],
    viewerName,
  };
}

/** May this viewer SEE this request row? */
export function rowInFinancialScope(
  employeeId: string,
  ctx: FinancialApproverContext,
): boolean {
  if (!ctx.canViewInbox) return String(employeeId) === ctx.viewerId;
  if (ctx.allowedEmployeeIds == null) return true;
  return ctx.allowedEmployeeIds.has(String(employeeId));
}

/** May this viewer Approve/Reject this request row? */
export function rowCanFinancialApprove(
  employeeId: string,
  ctx: FinancialApproverContext,
): boolean {
  if (!ctx.canApprove) return false;
  if (ctx.approveEmployeeIds == null) return true;
  return ctx.approveEmployeeIds.has(String(employeeId));
}
