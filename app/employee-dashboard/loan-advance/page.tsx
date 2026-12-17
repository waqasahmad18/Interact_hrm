"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./loan-advance.module.css";

type HierarchyPerson = {
  id: string;
  name: string;
  role?: string;
  jobTitle?: string | null;
  pseudonym?: string | null;
  departmentName?: string | null;
};

type HistoryRow = {
  id: number;
  request_type: string;
  amount: number;
  installments?: number | null;
  start_month?: string | null;
  reason?: string | null;
  status: string;
  requested_at: string;
  admin_remark?: string | null;
};

function nextMonthYm() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function personLabel(p: HierarchyPerson | null | undefined) {
  if (!p) return "—";
  const title = p.jobTitle || p.role || "";
  return title ? `${p.name} (${title})` : p.name;
}

export default function EmployeeLoanAdvanceRequestPage() {
  const [employeeId, setEmployeeId] = useState("");
  const [employeeName, setEmployeeName] = useState("Employee");
  const [department, setDepartment] = useState("");
  const [manager, setManager] = useState<HierarchyPerson | null>(null);
  const [ceo, setCeo] = useState<HierarchyPerson | null>(null);
  const [hierarchyLoading, setHierarchyLoading] = useState(true);

  const [type, setType] = useState<"advance" | "loan">("advance");
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("3");
  const [startMonth, setStartMonth] = useState(nextMonthYm);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [history, setHistory] = useState<HistoryRow[]>([]);

  const installmentAmt = useMemo(() => {
    if (type !== "loan") return "";
    const a = Number(amount);
    const n = Math.max(1, Math.floor(Number(installments) || 0));
    if (!Number.isFinite(a) || a <= 0) return "";
    return (Math.round((a / n) * 100) / 100).toFixed(2);
  }, [type, amount, installments]);

  const loadHistory = useCallback(async (id: string) => {
    if (!id) {
      setHistory([]);
      return;
    }
    try {
      const res = await fetch(
        `/api/financial-requests?employeeId=${encodeURIComponent(id)}&ts=${Date.now()}`,
        { cache: "no-store" },
      );
      const data = await res.json();
      if (data.success) setHistory(data.requests || []);
      else setHistory([]);
    } catch {
      setHistory([]);
    }
  }, []);

  const loadHierarchy = useCallback(async (id: string) => {
    setHierarchyLoading(true);
    try {
      const res = await fetch(
        `/api/employee-hierarchy?employeeId=${encodeURIComponent(id)}`,
        { cache: "no-store" },
      );
      const data = await res.json();
      if (!data?.success) {
        setManager(null);
        setCeo(null);
        return;
      }
      if (data.departmentName) setDepartment(String(data.departmentName));
      setManager(data.reportsTo || null);
      setCeo(data.departmentHead || null);
    } catch {
      setManager(null);
      setCeo(null);
    } finally {
      setHierarchyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const id =
      localStorage.getItem("employeeId") || localStorage.getItem("loginId") || "";
    const name = localStorage.getItem("employeeName") || "Employee";
    setEmployeeId(id);
    setEmployeeName(name);
    if (!id) {
      setHierarchyLoading(false);
      return;
    }
    void loadHistory(id);
    void loadHierarchy(id);
    void fetch(`/api/employee-profile?employeeId=${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.success) {
          if (data.name) setEmployeeName(data.name);
          if (data.department || data.department_name) {
            setDepartment(String(data.department || data.department_name));
          }
        }
      })
      .catch(() => undefined);
  }, [loadHistory, loadHierarchy]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg({});
    if (!employeeId) {
      setMsg({ err: "Employee session not found. Please log in again." });
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMsg({ err: "Enter a valid amount (PKR)." });
      return;
    }
    if (!reason.trim()) {
      setMsg({ err: "Please enter a short reason for this request." });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/financial-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employee_id: employeeId,
          employee_name: employeeName,
          request_type: type,
          amount: amt,
          installments: type === "loan" ? Math.max(1, Math.floor(Number(installments) || 0)) : undefined,
          start_month: type === "loan" ? startMonth : undefined,
          reason: reason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || "Could not submit request");
      }
      const routeNote =
        manager || ceo
          ? ` It will go for approval to ${[
              manager ? `Manager: ${manager.name}` : null,
              ceo && (!manager || ceo.id !== manager.id) ? `CEO: ${ceo.name}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}.`
          : " It will go for approval in your hierarchy.";
      setMsg({
        ok: `${type === "loan" ? "Loan" : "Advance"} request of PKR ${amt.toLocaleString()} submitted.${routeNote}`,
      });
      setAmount("");
      setReason("");
      setInstallments("3");
      void loadHistory(employeeId);
    } catch (err: unknown) {
      setMsg({ err: err instanceof Error ? err.message : "Submit failed" });
    } finally {
      setSubmitting(false);
    }
  };

  const sameBoss = Boolean(manager && ceo && manager.id === ceo.id);

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <p className={styles.eyebrow}>
          <span className={styles.eyebrowDot} aria-hidden />
          Requests
        </p>
        <h1 className={styles.heroTitle}>Loan &amp; Advance</h1>
        <p className={styles.heroSub}>
          Submit a salary advance or loan request. It routes to your Manager / CEO in the
          hierarchy for approval.
        </p>
        <div className={styles.viewChip}>
          Requesting as: <strong>{employeeName}</strong>
          {department ? (
            <>
              <span aria-hidden>·</span>
              {department}
            </>
          ) : null}
        </div>
      </header>

      <nav className={styles.dashTabs} aria-label="Loan & Advance">
        <button type="button" className={`${styles.dashTab} ${styles.dashTabActive}`}>
          New Request
        </button>
      </nav>

      <section className={styles.hierarchyCard} aria-label="Approval hierarchy">
        <h2 className={styles.hierarchyTitle}>Your approval path</h2>
        <p className={styles.hierarchyHint}>
          This request is visible to your reporting line after you submit.
        </p>
        {hierarchyLoading ? (
          <p className={styles.hierarchyLoading}>Loading manager / CEO…</p>
        ) : (
          <div className={styles.hierarchyGrid}>
            <div className={styles.hierarchyItem}>
              <span className={styles.hierarchyLabel}>Manager</span>
              <strong className={styles.hierarchyName}>{personLabel(manager)}</strong>
            </div>
            <div className={styles.hierarchyItem}>
              <span className={styles.hierarchyLabel}>
                {sameBoss ? "Manager / CEO" : "CEO / Dept head"}
              </span>
              <strong className={styles.hierarchyName}>
                {sameBoss ? personLabel(manager) : personLabel(ceo)}
              </strong>
            </div>
          </div>
        )}
      </section>

      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>New request</h2>
        <p className={styles.panelHint}>
          Choose type (salary advance or loan), enter amount in PKR, and submit for hierarchy
          approval.
        </p>
        {msg.ok && <p className={styles.msgOk}>{msg.ok}</p>}
        {msg.err && <p className={styles.msgErr}>{msg.err}</p>}
        <form onSubmit={onSubmit}>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="la-type">
                Type
              </label>
              <select
                id="la-type"
                className={styles.select}
                value={type}
                onChange={(e) => setType(e.target.value as "advance" | "loan")}
              >
                <option value="advance">Salary advance</option>
                <option value="loan">Loan</option>
              </select>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="la-amt">
                Amount (PKR)
              </label>
              <input
                id="la-amt"
                className={styles.input}
                type="number"
                min={1}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
                required
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Repayment</label>
              {type === "advance" ? (
                <div className={styles.repayNote}>
                  Advance: one-time deduction from next salary
                </div>
              ) : (
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  max={60}
                  value={installments}
                  onChange={(e) => setInstallments(e.target.value)}
                  placeholder="Installments"
                  title="Number of monthly installments"
                />
              )}
            </div>
            <div className={styles.field}>
              <label className={styles.label}>
                {type === "loan" ? "Installment amount (PKR)" : "Deduction"}
              </label>
              {type === "loan" ? (
                <input
                  className={`${styles.input} ${styles.inputReadonly}`}
                  value={installmentAmt}
                  readOnly
                  placeholder="Calculated automatically"
                />
              ) : (
                <div className={styles.repayNote}>Full amount next payroll</div>
              )}
            </div>

            {type === "loan" && (
              <div className={styles.field}>
                <label className={styles.label} htmlFor="la-start">
                  Start month
                </label>
                <input
                  id="la-start"
                  className={styles.input}
                  type="month"
                  value={startMonth}
                  onChange={(e) => setStartMonth(e.target.value)}
                  required
                />
              </div>
            )}

            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.label} htmlFor="la-reason">
                Reason
              </label>
              <textarea
                id="la-reason"
                className={styles.textarea}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Briefly explain why you need this…"
                required
              />
            </div>
          </div>
          <div className={styles.actions}>
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={submitting || !employeeId}
            >
              {submitting ? "Submitting…" : "Submit request"}
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={() => {
                setAmount("");
                setReason("");
                setMsg({});
              }}
            >
              Clear
            </button>
          </div>
        </form>
      </section>

      <section className={styles.panel} style={{ marginTop: 16 }}>
        <h2 className={styles.panelTitle}>Your requests</h2>
        {history.length === 0 ? (
          <p className={styles.panelHint} style={{ marginBottom: 0 }}>
            No requests yet.
          </p>
        ) : (
          <ul className={styles.historyList}>
            {history.map((row) => (
              <li key={row.id} className={styles.historyItem}>
                <div className={styles.historyTop}>
                  <span className={styles.historyAmount}>
                    {row.request_type === "loan" ? "Loan" : "Advance"} · PKR{" "}
                    {Number(row.amount).toLocaleString()}
                  </span>
                  <span
                    className={`${styles.badge} ${
                      row.status === "approved"
                        ? styles.badgeOk
                        : row.status === "rejected"
                          ? styles.badgeBad
                          : styles.badgePending
                    }`}
                  >
                    {row.status}
                  </span>
                </div>
                <div className={styles.historyMeta}>
                  {row.requested_at ? new Date(row.requested_at).toLocaleString() : ""}
                  {row.request_type === "loan" && row.installments
                    ? ` · ${row.installments} installments`
                    : ""}
                  {row.admin_remark ? ` · Note: ${row.admin_remark}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
