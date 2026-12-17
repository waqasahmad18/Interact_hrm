import "server-only";
import { query } from "@/lib/db";

export type EmployeeBalances = {
  loanRemaining: number;
  advanceRemaining: number;
  /** Unpaid installment amount due this payroll month (or next upcoming). */
  monthlyDeduction: number;
};

function idKey(v: unknown): string {
  return String(v ?? "").trim();
}

function isClosedStatus(status: unknown): boolean {
  const s = String(status || "")
    .trim()
    .toLowerCase();
  return ["paid", "cancelled", "canceled", "closed", "stop", "stopped", "cleared"].includes(
    s,
  );
}

function installmentDue(row: {
  payable_this_month?: unknown;
  original_amount?: unknown;
  paid_amount?: unknown;
}): number {
  const payable =
    Number(row.payable_this_month ?? row.original_amount ?? 0) || 0;
  const paid = Number(row.paid_amount ?? 0) || 0;
  return Math.max(0, Math.round((payable - paid) * 100) / 100);
}

function currentYm(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Outstanding loan installments + unpaid advances per employee id. */
export async function loadEmployeeBalances(
  employeeIds: string[],
): Promise<Map<string, EmployeeBalances>> {
  const map = new Map<string, EmployeeBalances>();
  const ids = [
    ...new Set(employeeIds.map(idKey).filter((id) => /^\d+$/.test(id))),
  ];
  for (const id of ids) {
    map.set(id, {
      loanRemaining: 0,
      advanceRemaining: 0,
      monthlyDeduction: 0,
    });
  }
  if (!ids.length) return map;

  // Pass both string + number so Mongo adapter matches either storage shape.
  const idParams = ids.flatMap((id) => [id, Number(id)]);
  const placeholders = idParams.map(() => "?").join(",");
  const ym = currentYm();

  try {
    const [loanRows]: any = await query(
      `SELECT employee_id, month, original_amount, paid_amount, payable_this_month, status
       FROM loan_installments
       WHERE employee_id IN (${placeholders})`,
      idParams,
    );
    const byEmp = new Map<
      string,
      { remaining: number; byMonth: Map<string, number> }
    >();
    for (const row of Array.isArray(loanRows) ? loanRows : []) {
      const id = idKey(row.employee_id);
      if (!ids.includes(id)) continue;
      if (isClosedStatus(row.status)) continue;
      const due = installmentDue(row);
      if (!(due > 0)) continue;
      const cur = byEmp.get(id) || { remaining: 0, byMonth: new Map() };
      cur.remaining = Math.round((cur.remaining + due) * 100) / 100;
      const month = String(row.month || "").trim();
      if (month) {
        cur.byMonth.set(
          month,
          Math.round(((cur.byMonth.get(month) || 0) + due) * 100) / 100,
        );
      }
      byEmp.set(id, cur);
    }
    for (const [id, cur] of byEmp) {
      const entry = map.get(id) || {
        loanRemaining: 0,
        advanceRemaining: 0,
        monthlyDeduction: 0,
      };
      entry.loanRemaining = cur.remaining;
      // Prefer this month; else earliest upcoming unpaid month.
      let monthly = cur.byMonth.get(ym) || 0;
      if (!(monthly > 0)) {
        const upcoming = [...cur.byMonth.keys()].filter((m) => m >= ym).sort();
        if (upcoming.length) monthly = cur.byMonth.get(upcoming[0]) || 0;
        else {
          const past = [...cur.byMonth.keys()].sort();
          if (past.length) monthly = cur.byMonth.get(past[past.length - 1]) || 0;
        }
      }
      entry.monthlyDeduction =
        Math.round((entry.monthlyDeduction + monthly) * 100) / 100;
      map.set(id, entry);
    }
  } catch {
    /* table may be missing */
  }

  try {
    const [advRows]: any = await query(
      `SELECT employee_id, advance_amount, status
       FROM advance_salary
       WHERE employee_id IN (${placeholders})`,
      idParams,
    );
    for (const row of Array.isArray(advRows) ? advRows : []) {
      const id = idKey(row.employee_id);
      if (!ids.includes(id)) continue;
      if (isClosedStatus(row.status || "active")) continue;
      const amt = Number(row.advance_amount) || 0;
      if (!(amt > 0)) continue;
      const cur = map.get(id) || {
        loanRemaining: 0,
        advanceRemaining: 0,
        monthlyDeduction: 0,
      };
      cur.advanceRemaining =
        Math.round((cur.advanceRemaining + amt) * 100) / 100;
      // Advances typically deduct in full next payroll — count toward monthly due.
      cur.monthlyDeduction =
        Math.round((cur.monthlyDeduction + amt) * 100) / 100;
      map.set(id, cur);
    }
  } catch {
    /* ignore */
  }

  return map;
}

export function remainingForRequest(
  row: {
    status?: string;
    request_type?: string;
    amount?: number;
    employee_id?: string;
  },
  balances: Map<string, EmployeeBalances>,
): number | null {
  const status = String(row.status || "").toLowerCase();
  const amount = Number(row.amount) || 0;
  if (status === "rejected") return 0;
  if (status === "pending") return null;
  if (status !== "approved") return null;
  const bal = balances.get(idKey(row.employee_id));
  if (!bal) return amount;
  if (String(row.request_type || "").toLowerCase() === "loan") {
    return bal.loanRemaining;
  }
  return bal.advanceRemaining;
}

export function totalMonthlyDeduction(
  balances: Map<string, EmployeeBalances>,
  employeeIds?: string[],
): number {
  const ids = employeeIds?.length
    ? employeeIds.map(idKey)
    : [...balances.keys()];
  let sum = 0;
  for (const id of ids) {
    sum += balances.get(id)?.monthlyDeduction || 0;
  }
  return Math.round(sum * 100) / 100;
}
