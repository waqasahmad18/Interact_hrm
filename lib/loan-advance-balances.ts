import "server-only";
import { query } from "@/lib/db";

export type EmployeeBalances = {
  loanRemaining: number;
  advanceRemaining: number;
};

/** Outstanding loan installments + unpaid advances per employee id. */
export async function loadEmployeeBalances(
  employeeIds: string[],
): Promise<Map<string, EmployeeBalances>> {
  const map = new Map<string, EmployeeBalances>();
  const ids = [
    ...new Set(
      employeeIds.map((id) => String(id || "").trim()).filter((id) => /^\d+$/.test(id)),
    ),
  ];
  for (const id of ids) {
    map.set(id, { loanRemaining: 0, advanceRemaining: 0 });
  }
  if (!ids.length) return map;

  const placeholders = ids.map(() => "?").join(",");
  const nums = ids.map(Number);

  try {
    const [loanRows]: any = await query(
      `SELECT CAST(employee_id AS CHAR) AS employee_id,
              SUM(
                GREATEST(
                  COALESCE(payable_this_month, original_amount, 0) - COALESCE(paid_amount, 0),
                  0
                )
              ) AS remaining
       FROM loan_installments
       WHERE employee_id IN (${placeholders})
         AND LOWER(COALESCE(status, '')) NOT IN ('paid', 'cancelled', 'canceled', 'closed')
       GROUP BY employee_id`,
      nums,
    );
    for (const row of Array.isArray(loanRows) ? loanRows : []) {
      const id = String(row.employee_id || "").trim();
      const cur = map.get(id) || { loanRemaining: 0, advanceRemaining: 0 };
      cur.loanRemaining = Math.round((Number(row.remaining) || 0) * 100) / 100;
      map.set(id, cur);
    }
  } catch {
    /* table may be missing on some envs */
  }

  try {
    const [advRows]: any = await query(
      `SELECT CAST(employee_id AS CHAR) AS employee_id,
              SUM(COALESCE(advance_amount, 0)) AS remaining
       FROM advance_salary
       WHERE employee_id IN (${placeholders})
         AND LOWER(COALESCE(status, 'active')) NOT IN ('paid', 'cancelled', 'canceled', 'cleared')
       GROUP BY employee_id`,
      nums,
    );
    for (const row of Array.isArray(advRows) ? advRows : []) {
      const id = String(row.employee_id || "").trim();
      const cur = map.get(id) || { loanRemaining: 0, advanceRemaining: 0 };
      cur.advanceRemaining = Math.round((Number(row.remaining) || 0) * 100) / 100;
      map.set(id, cur);
    }
  } catch {
    /* ignore */
  }

  return map;
}

export function remainingForRequest(row: {
  status?: string;
  request_type?: string;
  amount?: number;
  employee_id?: string;
}, balances: Map<string, EmployeeBalances>): number | null {
  const status = String(row.status || "").toLowerCase();
  const amount = Number(row.amount) || 0;
  if (status === "rejected") return 0;
  if (status === "pending") return null;
  if (status !== "approved") return null;
  const bal = balances.get(String(row.employee_id || "").trim());
  if (!bal) return amount;
  if (String(row.request_type || "").toLowerCase() === "loan") {
    return bal.loanRemaining;
  }
  return bal.advanceRemaining;
}
