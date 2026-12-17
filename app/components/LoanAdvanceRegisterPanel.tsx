"use client";

import React, { useMemo, useState } from "react";
import styles from "./LoanAdvanceRegisterPanel.module.css";
import type { LoanAdvanceRequestRow } from "./LoanAdvanceRequestsTable";

export type RegisterSummary = {
  awaitingHr?: number;
  awaitingManager?: number;
  activeLoans?: number;
  activeAdvances?: number;
  totalDisbursed?: number;
  outstanding?: number;
  monthlyDeductionDue?: number;
};

export type RegisterRow = LoanAdvanceRequestRow & {
  approved_amount?: number | null;
  remaining_amount?: number | null;
};

type Props = {
  rows: RegisterRow[];
  summary?: RegisterSummary | null;
  loading?: boolean;
  emptyHint?: string;
};

function fmtMoney(n: number | null | undefined) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return `PKR ${Number(n).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`;
}

function fmtDate(raw: string | null | undefined) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleDateString();
}

function decisionLabel(status: string) {
  const s = String(status || "").toLowerCase();
  if (s === "pending") return "Awaiting CEO";
  if (s === "approved") return "Approved";
  if (s === "rejected") return "Rejected";
  return status || "—";
}

function badgeClass(status: string) {
  const s = String(status || "").toLowerCase();
  if (s === "approved") return styles.badgeOk;
  if (s === "rejected") return styles.badgeBad;
  return styles.badgePending;
}

export default function LoanAdvanceRegisterPanel({
  rows,
  summary,
  loading,
  emptyHint = "Nothing here yet.",
}: Props) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"all" | "loan" | "advance">("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (category !== "all" && String(r.request_type) !== category) return false;
      if (statusFilter !== "all" && String(r.status) !== statusFilter) return false;
      if (!q) return true;
      const blob = [
        r.employee_id,
        r.employee_code,
        r.employee_name,
        r.pseudonym,
        r.department_name,
        r.request_type,
        r.status,
        r.reason,
        r.decision_by_name,
      ]
        .map((x) => String(x || "").toLowerCase())
        .join(" ");
      return blob.includes(q);
    });
  }, [rows, search, category, statusFilter]);

  const stats = useMemo(() => {
    const s = summary || {};
    return [
      { label: "Awaiting HR", value: String(s.awaitingHr ?? 0) },
      {
        label: "Awaiting manager",
        value: String(s.awaitingManager ?? 0),
      },
      { label: "Active loans", value: String(s.activeLoans ?? 0) },
      { label: "Active advances", value: String(s.activeAdvances ?? 0) },
      { label: "Total disbursed", value: fmtMoney(s.totalDisbursed ?? 0) },
      { label: "Outstanding", value: fmtMoney(s.outstanding ?? 0) },
      {
        label: "Monthly deduction due",
        value: fmtMoney(s.monthlyDeductionDue ?? 0),
      },
    ];
  }, [summary]);

  const downloadCsv = () => {
    const headers = [
      "Employee ID",
      "Employee Name",
      "Pseudo Name",
      "Department",
      "Employment Status",
      "Type",
      "Request Date",
      "Requested Amount",
      "Approved Amount",
      "Remaining",
      "Installments",
      "Status",
      "Decision By",
      "Remarks",
      "Reason",
    ];
    const lines = filtered.map((r) =>
      [
        r.employee_id,
        r.employee_name,
        r.pseudonym || "",
        r.department_name || "",
        r.employment_status || "",
        r.request_type,
        r.requested_at || "",
        r.amount,
        r.approved_amount ?? "",
        r.remaining_amount ?? "",
        r.installments ?? "",
        r.status,
        r.decision_by_name || "",
        r.ceo_remarks || r.admin_remark || "",
        (r.reason || "").replace(/\s+/g, " ").trim(),
      ]
        .map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[headers.join(","), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `loan-advance-register-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.stats}>
        {stats.map((s) => (
          <div key={s.label} className={styles.statCard}>
            <p className={styles.statValue}>{s.value}</p>
            <p className={styles.statLabel}>{s.label}</p>
          </div>
        ))}
      </div>

      <section className={styles.panel}>
        <h2 className={styles.title}>Loan / advance register</h2>

        <div className={styles.filterBar}>
          <div className={styles.searchWide}>
            <label htmlFor="la-reg-search">Search</label>
            <input
              id="la-reg-search"
              className={styles.input}
              type="search"
              placeholder="name or code"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className={styles.filterField}>
            <label htmlFor="la-reg-cat">Category</label>
            <select
              id="la-reg-cat"
              className={styles.select}
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as "all" | "loan" | "advance")
              }
            >
              <option value="all">Loans &amp; Advances</option>
              <option value="loan">Loans</option>
              <option value="advance">Advances</option>
            </select>
          </div>
          <div className={styles.filterField}>
            <label htmlFor="la-reg-status">Status</label>
            <select
              id="la-reg-status"
              className={styles.select}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All</option>
              <option value="pending">Awaiting CEO</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Employee ID</th>
                <th>Employee Name</th>
                <th>Pseudo Name</th>
                <th>Department</th>
                <th>Employment Status</th>
                <th>Type</th>
                <th>Request Date</th>
                <th>Requested Amount</th>
                <th>Approved Amount</th>
                <th>Remaining</th>
                <th>Decision</th>
                <th>Decision By</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={13} className={styles.empty}>
                    Loading…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={13} className={styles.empty}>
                    {emptyHint}
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id}>
                    <td>{r.employee_id}</td>
                    <td>{r.employee_name}</td>
                    <td>{r.pseudonym || "—"}</td>
                    <td>{r.department_name || "—"}</td>
                    <td>{r.employment_status || "—"}</td>
                    <td className={styles.cap}>
                      {r.request_type === "loan" ? "Loan" : "Advance"}
                    </td>
                    <td>{fmtDate(r.requested_at)}</td>
                    <td>{fmtMoney(r.amount)}</td>
                    <td>{fmtMoney(r.approved_amount)}</td>
                    <td>{fmtMoney(r.remaining_amount)}</td>
                    <td>
                      <span
                        className={`${styles.badge} ${badgeClass(r.status)}`}
                      >
                        {decisionLabel(r.status)}
                      </span>
                    </td>
                    <td>{r.decision_by_name || "—"}</td>
                    <td>{r.ceo_remarks || r.admin_remark || "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className={styles.footer}>
          <button type="button" className={styles.csvBtn} onClick={downloadCsv}>
            Download CSV
          </button>
          <p className={styles.meta}>
            Showing {filtered.length} of {rows.length} record
            {rows.length === 1 ? "" : "s"}
          </p>
        </div>
      </section>
    </div>
  );
}
