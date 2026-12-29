import { pool, query } from "@/lib/db";
import { getDateStringInTimeZone } from "@/lib/timezone";
import {
  resolveFinancialApproverContext,
  rowInFinancialScope,
} from "@/lib/financial-request-scope";
import {
  ensureFinancialRequestsTable,
  FINANCIAL_REQUESTS_TABLE,
} from "@/lib/financial-requests-table";
import {
  loadEmployeeBalances,
  loadLoanInstallmentSchedules,
  remainingForRequest,
  scheduleForLoanRequest,
} from "@/lib/loan-advance-balances";
import { syncLoanInstallmentFromLegacy } from "@/lib/employee-financial-history";

export const PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE =
  "payroll_loan_advance_processed";

export type LoanAdvanceReportType = "advance" | "loan";

export type LoanAdvanceReportRow = {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  pseudonym: string | null;
  department_name: string | null;
  payroll_month: string;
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

function isYearMonth(value: string) {
  return /^\d{4}-\d{2}$/.test(value);
}

function isYearMonthDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function addMonth(ym: string) {
  const [year, month] = ym.split("-").map(Number);
  const next = new Date(year, month, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}

export function monthsOverlappingDateRange(fromDate: string, toDate: string): string[] {
  let start = String(fromDate || "").trim();
  let end = String(toDate || "").trim();
  if (start && !isYearMonthDay(start)) start = "";
  if (end && !isYearMonthDay(end)) end = "";
  if (!start && !end) return [];
  if (!start) start = end;
  if (!end) end = start;
  if (start > end) {
    const swap = start;
    start = end;
    end = swap;
  }
  const months: string[] = [];
  let cursor = start.slice(0, 7);
  const last = end.slice(0, 7);
  while (cursor <= last && months.length < 36) {
    months.push(cursor);
    cursor = addMonth(cursor);
  }
  return months;
}

export function resolveLoanAdvanceReportMonths(opts: {
  month?: string;
  fromDate?: string;
  toDate?: string;
}): string[] {
  const fromDate = String(opts.fromDate || "").trim();
  const toDate = String(opts.toDate || "").trim();
  if (fromDate || toDate) {
    return monthsOverlappingDateRange(fromDate, toDate);
  }
  const month = String(opts.month || "").trim() || currentPayrollMonth();
  return isYearMonth(month) ? [month] : [];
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
        amount DECIMAL(12,2) NOT NULL DEFAULT 0,
        processed_at VARCHAR(32) NOT NULL,
        processed_by VARCHAR(64) NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_pla_processed (payroll_month, employee_id, item_type),
        KEY idx_pla_processed_month (payroll_month)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    try {
      await conn.execute(
        `ALTER TABLE ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
         ADD COLUMN amount DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER item_type`,
      );
    } catch {
      /* column already exists */
    }
  } finally {
    conn.release();
  }
}

function idVariants(employeeId: string): Array<string | number> {
  const id = canonicalId(employeeId);
  if (/^\d+$/.test(id)) return [id, Number(id)];
  return id ? [id] : [];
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

async function fallbackProcessedAmount(
  employeeId: string,
  itemType: LoanAdvanceReportType,
  month: string,
): Promise<number> {
  const ids = idVariants(employeeId);
  if (!ids.length) return 0;
  const placeholders = ids.map(() => "?").join(",");
  try {
    if (itemType === "loan") {
      const [rows]: any = await query(
        `SELECT COALESCE(payable_this_month, original_amount, paid_amount, 0) AS amount
         FROM loan_installments
         WHERE employee_id IN (${placeholders}) AND month = ?
         LIMIT 1`,
        [...ids, month],
      );
      return num(asRows<{ amount?: unknown }>(rows)[0]?.amount);
    }
    const [advRows]: any = await query(
      `SELECT amount
       FROM employee_advances
       WHERE employee_id IN (${placeholders}) AND payroll_month = ?
       ORDER BY id DESC LIMIT 1`,
      [...ids, month],
    );
    const ledger = num(asRows<{ amount?: unknown }>(advRows)[0]?.amount);
    if (ledger > 0) return ledger;
    const [legacy]: any = await query(
      `SELECT advance_amount AS amount
       FROM advance_salary
       WHERE employee_id IN (${placeholders})
       ORDER BY id DESC LIMIT 1`,
      ids,
    );
    return num(asRows<{ amount?: unknown }>(legacy)[0]?.amount);
  } catch {
    return 0;
  }
}

export async function loadProcessedLoanAdvanceMaps(month: string): Promise<{
  advances: Map<string, number>;
  loans: Map<string, number>;
}> {
  const advances = new Map<string, number>();
  const loans = new Map<string, number>();
  await ensurePayrollLoanAdvanceProcessedTable();
  try {
    let rows: unknown;
    try {
      const [withAmount]: any = await query(
        `SELECT employee_id, item_type, amount
         FROM ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
         WHERE payroll_month = ?`,
        [month],
      );
      rows = withAmount;
    } catch {
      const [withoutAmount]: any = await query(
        `SELECT employee_id, item_type
         FROM ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
         WHERE payroll_month = ?`,
        [month],
      );
      rows = withoutAmount;
    }
    for (const row of asRows<{
      employee_id?: unknown;
      item_type?: unknown;
      amount?: unknown;
    }>(rows)) {
      const id = canonicalId(row.employee_id);
      const type = String(row.item_type || "").toLowerCase();
      if (!id || (type !== "advance" && type !== "loan")) continue;
      let amount = num(row.amount);
      if (!(amount > 0)) {
        amount = await fallbackProcessedAmount(id, type, month);
      }
      if (!(amount > 0)) continue;
      if (type === "advance") advances.set(id, (advances.get(id) || 0) + amount);
      else loans.set(id, (loans.get(id) || 0) + amount);
    }
  } catch {
    /* table may not exist yet */
  }
  return { advances, loans };
}

function mapsFromPending(pending: {
  advances: Map<string, number>;
  loans: Map<string, number>;
}) {
  const advances: Record<string, number> = {};
  const loans: Record<string, number> = {};
  for (const [id, amount] of pending.advances) advances[id] = amount;
  for (const [id, amount] of pending.loans) loans[id] = amount;
  return { advances, loans };
}

/** Monthly Payroll source: current month waits for Report Process, then uses processed amounts even after the page marks Paid. */
export async function loadPayrollLoanAdvanceMaps(month: string): Promise<{
  advances: Record<string, number>;
  loans: Record<string, number>;
}> {
  if (monthRequiresLoanAdvanceProcess(month)) {
    return mapsFromPending(await loadProcessedLoanAdvanceMaps(month));
  }
  return mapsFromPending(await loadPendingLoanAdvanceForMonth(month));
}

async function loadEmployeeMeta(ids: string[]) {
  const meta = new Map<
    string,
    {
      name: string;
      pseudonym: string | null;
      code: string | null;
      department: string | null;
    }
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
      pseudonym: pseudo || null,
      code: String(row.employee_code || "").trim() || null,
      department:
        String(row.department_name || "").trim() ||
        String(row.job_category || "").trim() ||
        null,
    });
  }
  return meta;
}

function requestDueMonth(row: Record<string, unknown>): string {
  const start = String(row.start_month || "").trim();
  if (/^\d{4}-\d{2}$/.test(start)) return start;
  const decided = String(row.decision_at || row.requested_at || "").trim();
  return decided.slice(0, 7);
}

function scheduleStatusOpen(status: unknown): boolean {
  const st = String(status || "pending").toLowerCase();
  return st !== "paid" && st !== "stop" && st !== "stopped";
}

/**
 * Current-month rows come from the Loan & Advance page:
 * approved requests only, with that page's schedule / remaining status.
 * Orphan payroll ledger rows (no page request) stay off the report.
 */
export async function loadPendingLoanAdvanceForMonth(month: string) {
  const advances = new Map<string, number>();
  const loans = new Map<string, number>();

  await ensureFinancialRequestsTable();
  let requests: Record<string, unknown>[] = [];
  try {
    const [rows]: any = await query(
      `SELECT employee_id, request_type, amount, installments, start_month, status,
              decision_at, requested_at
       FROM ${FINANCIAL_REQUESTS_TABLE}
       WHERE status = 'approved'`,
    );
    requests = asRows<Record<string, unknown>>(rows);
  } catch {
    return { advances, loans };
  }

  const ids = [
    ...new Set(
      requests.flatMap((row) => {
        const raw = String(row.employee_id ?? "").trim();
        const id = canonicalId(row.employee_id);
        return [raw, id].filter(Boolean);
      }),
    ),
  ];
  const schedules = await loadLoanInstallmentSchedules(ids);
  const balances = await loadEmployeeBalances(ids);

  for (const row of requests) {
    const rawId = String(row.employee_id ?? "").trim();
    const id = canonicalId(row.employee_id);
    if (!id) continue;
    const type = String(row.request_type || "").toLowerCase();

    if (type === "loan") {
      const schedule = scheduleForLoanRequest(
        schedules.get(id) || schedules.get(rawId) || [],
        String(row.start_month || "").trim() || null,
        row.installments != null ? Number(row.installments) : null,
      );
      const item = schedule.find((entry) => entry.month === month);
      if (!item || !scheduleStatusOpen(item.status)) continue;
      const amt = num(item.amount);
      if (amt > 0) loans.set(id, (loans.get(id) || 0) + amt);
      continue;
    }

    if (type === "advance") {
      if (requestDueMonth(row) !== month) continue;
      const remaining = remainingForRequest(
        {
          status: "approved",
          request_type: "advance",
          amount: num(row.amount),
          employee_id: id,
        },
        balances,
      );
      if (remaining != null && remaining > 0) {
        advances.set(id, Math.max(advances.get(id) || 0, remaining));
      }
    }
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
  const processedMaps = await loadProcessedLoanAdvanceMaps(month);
  const processedIds = [...processed].map((key) => key.split("|")[0]).filter(Boolean);
  const ids = [
    ...new Set([
      ...advances.keys(),
      ...loans.keys(),
      ...processedMaps.advances.keys(),
      ...processedMaps.loans.keys(),
      ...processedIds,
    ]),
  ];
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
      return;
    }
    rows.push({
      employee_id: employeeId,
      employee_code: info?.code || null,
      employee_name: info?.name || `Employee ${employeeId}`,
      pseudonym: info?.pseudonym || null,
      department_name: info?.department || null,
      payroll_month: month,
      item_type: itemType,
      amount,
      status: "Pending",
      processed: false,
    });
  };

  for (const [id, amount] of advances) push(id, "advance", amount);
  for (const [id, amount] of loans) push(id, "loan", amount);

  const countProcessed = (
    employeeId: string,
    itemType: LoanAdvanceReportType,
  ) => {
    const info = meta.get(employeeId);
    if (
      !opts.adminViewer &&
      (!ctx ||
        !rowInFinancialScope(employeeId, ctx, info?.department || null))
    ) {
      return;
    }
    processedCount += 1;
  };
  for (const key of processed) {
    const [employeeId, itemType] = key.split("|");
    if (itemType === "advance" || itemType === "loan") {
      countProcessed(employeeId, itemType);
    }
  }

  rows.sort((a, b) => {
    const monthCmp = String(a.payroll_month || "").localeCompare(String(b.payroll_month || ""));
    if (monthCmp) return monthCmp;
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

export async function buildLoanAdvanceReportForMonths(opts: {
  months: string[];
  viewerId: string;
  adminViewer: boolean;
}): Promise<{
  rows: LoanAdvanceReportRow[];
  pendingCount: number;
  processedCount: number;
}> {
  const months = [...new Set(opts.months.filter(isYearMonth))].sort();
  const rows: LoanAdvanceReportRow[] = [];
  let pendingCount = 0;
  let processedCount = 0;
  for (const month of months) {
    const report = await buildLoanAdvanceReport({
      month,
      viewerId: opts.viewerId,
      adminViewer: opts.adminViewer,
    });
    rows.push(...report.rows);
    pendingCount += report.pendingCount;
    processedCount += report.processedCount;
  }
  return { rows, pendingCount, processedCount };
}

async function markLoanInstallmentPaid(employeeId: string, month: string) {
  const ids = idVariants(employeeId);
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  let payable = 0;
  try {
    const [rows]: any = await query(
      `SELECT COALESCE(payable_this_month, original_amount, 0) AS amount, status
       FROM loan_installments
       WHERE employee_id IN (${placeholders}) AND month = ?
       LIMIT 1`,
      [...ids, month],
    );
    const row = asRows<{ amount?: unknown; status?: unknown }>(rows)[0];
    if (!row) return;
    const st = String(row.status || "pending").toLowerCase();
    if (st === "stop" || st === "stopped") return;
    payable = num(row.amount);
    await query(
      `UPDATE loan_installments
       SET status = 'paid',
           paid_amount = COALESCE(payable_this_month, original_amount, paid_amount, 0),
           updated_at = NOW()
       WHERE employee_id IN (${placeholders}) AND month = ?
         AND LOWER(COALESCE(status, 'pending')) NOT IN ('stop', 'stopped')`,
      [...ids, month],
    );
  } catch {
    return;
  }
  await syncLoanInstallmentFromLegacy({
    employeeId,
    month,
    payable: payable > 0 ? payable : null,
    status: "paid",
    paidAmount: payable > 0 ? payable : null,
  });
}

async function markAdvancePaid(employeeId: string, month: string) {
  const ids = idVariants(employeeId);
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  try {
    await query(
      `UPDATE employee_advances
       SET status = 'paid',
           notes = 'Marked paid from Loan and Advance report Process',
           updated_at = NOW()
       WHERE employee_id IN (${placeholders}) AND payroll_month = ?
         AND LOWER(COALESCE(status, 'active')) NOT IN ('paid', 'cancelled')`,
      [...ids, month],
    );
  } catch {
    /* ledger optional */
  }
  try {
    await query(
      `UPDATE advance_salary
       SET status = 'paid', updated_at = NOW()
       WHERE employee_id IN (${placeholders})
         AND LOWER(COALESCE(status, 'active')) NOT IN ('paid', 'cancelled', 'canceled', 'cleared')`,
      ids,
    );
  } catch {
    /* legacy optional */
  }
}

async function markProcessedPageStatusPaid(
  month: string,
  employeeId: string,
  itemType: LoanAdvanceReportType,
) {
  if (itemType === "loan") await markLoanInstallmentPaid(employeeId, month);
  else await markAdvancePaid(employeeId, month);
}

export async function processLoanAdvanceReport(opts: {
  month: string;
  viewerId: string;
  adminViewer: boolean;
}): Promise<{ processed: number }> {
  const report = await buildLoanAdvanceReport(opts);
  const pending = report.rows.filter((r) => !r.processed);

  await ensurePayrollLoanAdvanceProcessedTable();
  const nowIso = new Date().toISOString().slice(0, 19).replace("T", " ");
  const existing = await loadProcessedLoanAdvanceKeys(opts.month);
  let count = 0;
  for (const row of pending) {
    if (existing.has(processedKey(row.employee_id, row.item_type))) {
      await markProcessedPageStatusPaid(opts.month, row.employee_id, row.item_type);
      continue;
    }
    try {
      try {
        await query(
          `INSERT INTO ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
            (payroll_month, employee_id, item_type, amount, processed_at, processed_by)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            opts.month,
            row.employee_id,
            row.item_type,
            row.amount,
            nowIso,
            opts.viewerId || null,
          ],
        );
      } catch {
        await query(
          `INSERT INTO ${PAYROLL_LOAN_ADVANCE_PROCESSED_TABLE}
            (payroll_month, employee_id, item_type, processed_at, processed_by)
           VALUES (?, ?, ?, ?, ?)`,
          [opts.month, row.employee_id, row.item_type, nowIso, opts.viewerId || null],
        );
      }
      existing.add(processedKey(row.employee_id, row.item_type));
      count += 1;
    } catch {
      /* unique month+employee+type — already processed */
    }
    await markProcessedPageStatusPaid(opts.month, row.employee_id, row.item_type);
  }

  const processedMaps = await loadProcessedLoanAdvanceMaps(opts.month);
  let ctx = null as Awaited<ReturnType<typeof resolveFinancialApproverContext>>;
  if (!opts.adminViewer) {
    ctx = await resolveFinancialApproverContext(opts.viewerId);
  }
  const healIds = [
    ...processedMaps.loans.keys(),
    ...processedMaps.advances.keys(),
  ];
  const healMeta = await loadEmployeeMeta(healIds);
  const mayHeal = (employeeId: string) => {
    if (opts.adminViewer) return true;
    const info = healMeta.get(employeeId);
    return Boolean(
      ctx && rowInFinancialScope(employeeId, ctx, info?.department || null),
    );
  };
  for (const id of processedMaps.loans.keys()) {
    if (mayHeal(id)) await markProcessedPageStatusPaid(opts.month, id, "loan");
  }
  for (const id of processedMaps.advances.keys()) {
    if (mayHeal(id)) await markProcessedPageStatusPaid(opts.month, id, "advance");
  }
  return { processed: count };
}
