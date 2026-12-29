import { NextRequest, NextResponse } from "next/server";
import {
  filterPayrollMapsUntilProcessed,
  loadPendingLoanAdvanceForMonth,
} from "@/lib/loan-advance-payroll-report";

function idKeys(raw: string | number): string[] {
  const s = String(raw ?? "").trim();
  if (!s) return [];
  const keys = [s];
  if (/^\d+$/.test(s)) {
    const n = String(Number(s));
    if (n !== s) keys.push(n);
  }
  return keys;
}

function canonicalId(raw: string): string {
  if (/^\d+$/.test(raw)) return String(Number(raw));
  return raw;
}

/**
 * GET ?month=YYYY-MM
 * Same current-month loan/advance rows as the Loan & Advance page.
 */
export async function GET(req: NextRequest) {
  try {
    const month = req.nextUrl.searchParams.get("month") || "";
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json(
        { success: false, message: "month (YYYY-MM) required" },
        { status: 400 },
      );
    }

    const pending = await loadPendingLoanAdvanceForMonth(month);
    const advancesOut: Record<string, number> = {};
    const loansOut: Record<string, number> = {};
    for (const [id, amount] of pending.advances) {
      for (const k of idKeys(id)) advancesOut[k] = amount;
    }
    for (const [id, amount] of pending.loans) {
      for (const k of idKeys(id)) loansOut[k] = amount;
    }

    // Current month: hide until Reports → Loan and Advance → Process.
    const gated = await filterPayrollMapsUntilProcessed(
      month,
      advancesOut,
      loansOut,
    );
    const gatedBreakdown: Record<
      string,
      { advance: number; loan: number; total: number }
    > = {};
    const gatedCombined: Record<string, number> = {};
    const gatedIds = new Set<string>([
      ...Object.keys(gated.advances).map(canonicalId),
      ...Object.keys(gated.loans).map(canonicalId),
    ]);
    for (const id of gatedIds) {
      const advance = Math.max(...idKeys(id).map((k) => gated.advances[k] || 0), 0);
      const loan = Math.max(...idKeys(id).map((k) => gated.loans[k] || 0), 0);
      const total = advance + loan;
      if (total <= 0) continue;
      gatedBreakdown[id] = { advance, loan, total };
      for (const k of idKeys(id)) gatedCombined[k] = total;
    }

    return NextResponse.json({
      success: true,
      month,
      advances: gated.advances,
      loans: gated.loans,
      combined: gatedCombined,
      breakdown: gatedBreakdown,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error?.message || "Internal server error" },
      { status: 500 },
    );
  }
}
