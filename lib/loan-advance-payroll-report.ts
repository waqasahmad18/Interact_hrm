import { pool, query } from "@/lib/db";
import { getDateStringInTimeZone } from "@/lib/timezone";
import {
  resolveFinancialApproverContext,
  rowInFinancialScope,
} from "@/lib/financial-request-scope";

export const PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE =
  "payroll_loan_advance_processed";

export type LoanAdvanceReportType = "advance" | "loan";

export type LoanAdvanceReportRow = {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  item_type: LoanAdvanceReportType;
  amount: number;
  status: "Pending" | "Processed";
  processed: boolean;
};

function asRows<T>(result: unknown): T[] {
  if (Array.isArray(result) && Array.isArray((result as unknown[])[0])) {
    return (result as unknown[])[0] as T[];
  }
  if (Array.isArray(result)) return result as T[];
  return [];
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function canonicalId(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (/^\d+$/.test(s)) return String(Number(s));
  return s;
}

export function currentPayrollMonth(): string {
  return getDateStringInTimeZone(new Date()).slice(0, 7);
}

export async function ensurePayrollLoanAdvanceProcessedTable() {
  const conn = await pool.getConnection();
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE} (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        payroll_month VARCHAR(7) NOT NULL,
        employee_id VARCHAR(64) NOT NULL,
        item_type VARCHAR(16) NOT NULL,
        processed_at VARCHAR(32) NOT NULL,
        processed_by VARCHAR(64) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_pla_processed (payroll_month, employee_id, item_type),
        KEY idx_pla_processed_month (payroll_month)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } finally {
    conn.release();
  }
}

function processedKey(employeeId: string, itemType: string) {
  return `${canonicalId(employeeId)}|${itemType}`;
}

export async function loadProcessedLoanAdvanceKeys(
  month: string,
): Promise<Set<string>> {
  await ensurePayrollLoanAdvanceProcessedTable();
  const keys = new Set<string>();
  try {
    const [rows]: any = await query(
      `SELECT employee_id, item_type
       FROM ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
       WHERE payroll_month = ?`,
      [month],
    );
    for (const row of asRows<{ employee_id?: unknown; item_type?: unknown }>(rows)) {
      const id = canonicalId(row.employee_id);
      const type = String(row.item_type || "").toLowerCase();
      if (id && (type === "advance" || type === "loan")) {
        keys.add(processedKey(id, type));
      }
    }
  } catch {
    /* table may not exist yet */
  }
  return keys;
}

export function monthRequiresLoanAdvanceProcess(month: string): boolean {
  return /^\d{4}-\d{2}$/.test(month) && month === currentPayrollMonth();
}

export async function filterPayrollMapsUntilProcessed(
  month: string,
  advances: Record<string, number>,
  loans: Record<string, number>,
): Promise<{ advances: Record<string, number>; loans: Record<string, number> }> {
  if (!monthRequiresLoanAdvanceProcess(month)) {
    return { advances, loans };
  }
  const processed = await loadProcessedLoanAdvanceKeys(month);
  const nextAdvances: Record<string, number> = {};
  const nextLoans: Record<string, number> = {};
  for (const [id, amount] of Object.entries(advances)) {
    if (processed.has(processedKey(id, "advance"))) nextAdvances[id] = amount;
  }
  for (const [id, amount] of Object.entries(loans)) {
    if (processed.has(processedKey(id, "loan"))) nextLoans[id] = amount;
  }
  return { advances: nextAdvances, loans: nextLoans };
}

async function loadEmployeeMeta(ids: string[]) {
  const meta = new Map<
    string,
    { name: string; code: string | null; department: string | null }
  >();
  const clean = [...new Set(ids.map(canonicalId).filter(Boolean))];
  if (!clean.length) return meta;
  const idParams = clean.flatMap((id) =>
    /^\d+$/.test(id) ? [id, Number(id)] : [id],
  );
  const placeholders = idParams.map(() => "?").join(",");
  const [rows]: any = await query(
    `SELECT e.id, e.employee_code, e.first_name, e.last_name, e.pseudonym,
            d.name AS department_name, j.job_category
     FROM hrm_employees e
     LEFT JOIN employee_jobs j ON e.id = j.employee_id
     LEFT JOIN departments d ON j.department_id = d.id
     WHERE e.id IN (${placeholders})`,
    idParams,
  );
  for (const row of asRows<Record<string, unknown>>(rows)) {
    const id = canonicalId(row.id);
    const legal = `${String(row.first_name || "").trim()} ${String(row.last_name || "").trim()}`.trim();
    const pseudo = String(row.pseudonym || "").trim();
    meta.set(id, {
      name: legal || pseudo || `Employee ${id}`,
      code: String(row.employee_code || "").trim() || null,
      department:
        String(row.department_name || "").trim() ||
        String(row.job_category || "").trim() ||
        null,
    });
  }
  return meta;
}

/** Same unpaid current-month sources Monthly Payroll uses. */
export async function loadPendingLoanAdvanceForMonth(month: string) {
  const advances = new Map<string, number>();
  const loans = new Map<string, number>();
  const advancePaid = new Set<string>();

  try {
    const [rows]: any = await query(
      `SELECT employee_id, advance_amount, status
       FROM advance_salary
       WHERE DATE_FORMAT(created_at, '%Y-%m') = ?`,
      [month],
    );
    for (const row of asRows<Record<string, unknown>>(rows)) {
      const st = String(row.status || "active").toLowerCase();
      if (["paid", "stop", "stopped", "cancelled", "canceled"].includes(st)) continue;
      const id = canonicalId(row.employee_id);
      const amt = num(row.advance_amount);
      if (id && amt > 0) advances.set(id, Math.max(advances.get(id) || 0, amt));
    }
  } catch {
    /* ignore */
  }

  try {
    const [rows]: any = await query(
      `SELECT employee_id, amount, status
       FROM employee_advances
       WHERE payroll_month = ?`,
      [month],
    );
    for (const row of asRows<Record<string, unknown>>(rows)) {
      const st = String(row.status || "active").toLowerCase();
      if (["cancelled", "canceled", "stop", "stopped"].includes(st)) continue;
      const id = canonicalId(row.employee_id);
      const amt = num(row.amount);
      if (st === "paid" && id) advancePaid.add(id);
      if (id && amt > 0) advances.set(id, Math.max(advances.get(id) || 0, amt));
    }
  } catch {
    /* ignore */
  }

  const legacyLoanCovered = new Set<string>();
  try {
    // Register is source of truth. Any schedule row means history must not
    // fill months the register left empty (Pause/Edit/reschedule).
    const [registerIds]: any = await query(
      `SELECT employee_id FROM loan_installments`,
    );
    for (const row of asRows<{ employee_id?: unknown }>(registerIds)) {
      const id = canonicalId(row.employee_id);
      if (id) legacyLoanCovered.add(id);
    }
  } catch {
    /* ignore */
  }
  try {
    const [rows]: any = await query(
      `SELECT employee_id, original_amount, payable_this_month, status
       FROM loan_installments
       WHERE month = ?`,
      [month],
    );
    for (const row of asRows<Record<string, unknown>>(rows)) {
      const id = canonicalId(row.employee_id);
      if (id) legacyLoanCovered.add(id);
      const st = String(row.status || "pending").toLowerCase();
      if (st === "paid" || st === "stop" || st === "stopped") continue;
      const val = num(row.payable_this_month ?? row.original_amount);
      if (id && val > 0) loans.set(id, (loans.get(id) || 0) + val);
    }
  } catch {
    /* ignore */
  }

  try {
    const [rows]: any = await query(
      `SELECT li.payable_amount, li.paid_amount, li.status, l.employee_id
       FROM employee_loan_installments li
       INNER JOIN employee_loans l ON l.id = li.loan_id
       WHERE li.due_month = ?`,
      [month],
    );
    for (const row of asRows<Record<string, unknown>>(rows)) {
      const id = canonicalId(row.employee_id);
      if (!id || legacyLoanCovered.has(id)) continue;
      const st = String(row.status || "pending").toLowerCase();
      if (st === "paid" || st === "stopped" || st === "stop") continue;
      const due = Math.max(0, num(row.payable_amount) - num(row.paid_amount));
      if (due > 0) loans.set(id, (loans.get(id) || 0) + due);
    }
  } catch {
    /* ignore */
  }

  for (const id of [...advances.keys()]) {
    const loan = loans.get(id) || 0;
    if (advancePaid.has(id) && !(loan > 0)) advances.delete(id);
  }

  return { advances, loans };
}

export async function buildLoanAdvanceReport(opts: {
  month: string;
  viewerId: string;
  adminViewer: boolean;
}): Promise<{
  rows: LoanAdvanceReportRow[];
  pendingCount: number;
  processedCount: number;
}> {
  const month = opts.month;
  const { advances, loans } = await loadPendingLoanAdvanceForMonth(month);
  const processed = await loadProcessedLoanAdvanceKeys(month);
  const ids = [...new Set([...advances.keys(), ...loans.keys()])];
  const meta = await loadEmployeeMeta(ids);

  let ctx = null as Awaited<ReturnType<typeof resolveFinancialApproverContext>>;
  if (!opts.adminViewer) {
    ctx = await resolveFinancialApproverContext(opts.viewerId);
    if (!ctx?.canViewInbox) {
      return { rows: [], pendingCount: 0, processedCount: 0 };
    }
  }

  const rows: LoanAdvanceReportRow[] = [];
  let processedCount = 0;
  const push = (employeeId: string, itemType: LoanAdvanceReportType, amount: number) => {
    if (!(amount > 0)) return;
    const info = meta.get(employeeId);
    if (
      !opts.adminViewer &&
      (!ctx ||
        !rowInFinancialScope(employeeId, ctx, info?.department || null))
    ) {
      return;
    }
    const done = processed.has(processedKey(employeeId, itemType));
    if (done) {
      processedCount += 1;
      return;
    }
    rows.push({
      employee_id: employeeId,
      employee_code: info?.code || null,
      employee_name: info?.name || `Employee ${employeeId}`,
      department_name: info?.department || null,
      item_type: itemType,
      amount,
      status: "Pending",
      processed: false,
    });
  };

  for (const [id, amount] of advances) push(id, "advance", amount);
  for (const [id, amount] of loans) push(id, "loan", amount);

  rows.sort((a, b) => {
    const dept = String(a.department_name || "").localeCompare(String(b.department_name || ""));
    if (dept) return dept;
    return a.employee_name.localeCompare(b.employee_name);
  });

  return {
    rows,
    pendingCount: rows.length,
    processedCount,
  };
}

export async function processLoanAdvanceReport(opts: {
  month: string;
  viewerId: string;
  adminViewer: boolean;
}): Promise<{ processed: number }> {
  const report = await buildLoanAdvanceReport(opts);
  const pending = report.rows.filter((r) => !r.processed);
  if (!pending.length) return { processed: 0 };

  await ensurePayrollLoanAdvanceProcessedTable();
  const nowIso = new Date().toISOString().slice(0, 19).replace("T", " ");
  const existing = await loadProcessedLoanAdvanceKeys(opts.month);
  let count = 0;
  for (const row of pending) {
    if (existing.has(processedKey(row.employee_id, row.item_type))) continue;
    try {
      await query(
        `INSERT INTO ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
          (payroll_month, employee_id, item_type, processed_at, processed_by)
         VALUES (?, ?, ?, ?, ?)`,
        [opts.month, row.employee_id, row.item_type, nowIso, opts.viewerId || null],
      );
      existing.add(processedKey(row.employee_id, row.item_type));
      count += 1;
    } catch {
      /* unique month+employee+type — already processed */
    }
  }
  return { processed: count };
}
