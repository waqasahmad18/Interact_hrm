"use client";

import React, { useCallback, useEffect, useState } from "react";
import adminStyles from "@/app/admin/admin-page.module.css";
import { toastError, toastSuccess } from "@/lib/app-toast";
import { isAdminBrowserSession } from "@/lib/access-control/employee-shell";
import styles from "./LoanAdvanceReportPanel.module.css";

type ReportRow = {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  item_type: "advance" | "loan";
  amount: number;
  status: "Pending" | "Processed";
  processed: boolean;
};

function fmtAmount(n: number) {
  if (!Number.isFinite(n)) return "—";
  return `PKR ${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function currentMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  return `${year}-${month}`;
}

function viewerId() {
  if (typeof window === "undefined") return "";
  if (isAdminBrowserSession()) {
    return localStorage.getItem("loginId") || "admin";
  }
  return (
    localStorage.getItem("employeeId") ||
    localStorage.getItem("loginId") ||
    ""
  );
}

function viewerHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const admin = isAdminBrowserSession();
  const id = viewerId();
  const headers: Record<string, string> = {};
  if (id) {
    headers["x-employee-id"] = id;
    headers["x-hrm-employee-id"] = id;
  }
  if (admin) headers["x-hrm-portal"] = "admin";
  return headers;
}

function pendingRows(raw: unknown): ReportRow[] {
  return (Array.isArray(raw) ? raw : []).filter(
    (row: ReportRow) => !row.processed && Number(row.amount) > 0,
  );
}

export default function LoanAdvanceReportPanel() {
  const month = currentMonth();
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [canProcess, setCanProcess] = useState(false);
  const [processedCount, setProcessedCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const id = viewerId() || "admin";
      const res = await fetch(
        `/api/reports/loan-advance?month=${encodeURIComponent(month)}&viewerId=${encodeURIComponent(id)}&ts=${Date.now()}`,
        { cache: "no-store", headers: viewerHeaders() },
      );
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Could not load report");
        setRows([]);
        setCanProcess(false);
        setProcessedCount(0);
        return;
      }
      const nextRows = pendingRows(data.rows);
      setRows(nextRows);
      setCanProcess(Boolean(data.canProcess) && nextRows.length > 0);
      setProcessedCount(Number(data.processedCount) || 0);
    } catch {
      toastError("Could not load report");
      setRows([]);
      setCanProcess(false);
      setProcessedCount(0);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  const onProcess = async () => {
    if (!canProcess || processing) return;
    setProcessing(true);
    try {
      const id = viewerId() || "admin";
      const res = await fetch("/api/reports/loan-advance", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(),
        },
        body: JSON.stringify({
          month,
          viewerId: id,
          portal: isAdminBrowserSession() ? "admin" : undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Process failed");
        return;
      }
      const nextRows = pendingRows(data.rows);
      setRows(nextRows);
      setCanProcess(Boolean(data.canProcess) && nextRows.length > 0);
      setProcessedCount(Number(data.processedCount) || 0);
      toastSuccess(
        "This month's installments are Paid on Loan & Advance, and the values are in Monthly Payroll.",
      );
    } catch {
      toastError("Process failed");
    } finally {
      setProcessing(false);
    }
  };

  const processed = !loading && !canProcess && processedCount > 0;

  return (
    <div className={adminStyles.page}>
      <div className={adminStyles.inner}>
        <h1 className={adminStyles.title}>Loan and Advance</h1>
        <p className={adminStyles.subtitle}>
          Current month pending loan installments and advances. Process marks
          that month Paid on Loan & Advance and sends the values to Monthly
          Payroll.
        </p>

        <div className={styles.card}>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Name</th>
                  <th>Dept</th>
                  <th>Loan or Advance</th>
                  <th>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} className={styles.empty}>
                      Loading…
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={styles.empty}>
                      No pending loan installment or advance for this month.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={`${row.employee_id}-${row.item_type}`}>
                      <td>{row.employee_id}</td>
                      <td>{row.employee_name}</td>
                      <td>{row.department_name || "—"}</td>
                      <td>{row.item_type === "loan" ? "Loan" : "Advance"}</td>
                      <td>{fmtAmount(row.amount)}</td>
                      <td>
                        <span
                          className={
                            row.processed ? styles.badgeOk : styles.badgePending
                          }
                        >
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className={styles.footer}>
            <button
              type="button"
              className={styles.processBtn}
              onClick={() => void onProcess()}
              disabled={!canProcess || processing || loading}
            >
              {processing ? "Processing…" : processed ? "Processed" : "Process"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
