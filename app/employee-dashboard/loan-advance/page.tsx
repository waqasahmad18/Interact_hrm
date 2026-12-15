"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import AdminFinancialRequestsPage from "@/app/admin/financial-requests/page";
import LoanPage from "@/app/admin/loan/page";
import AdvancePage from "@/app/admin/advance/page";
import styles from "./loan-advance.module.css";

type HubTab = "new" | "requests" | "register" | "employees";
type RegisterSub = "loan" | "advance";

type EmpRow = {
  id: number | string;
  employee_code?: string;
  first_name?: string;
  middle_name?: string;
  last_name?: string;
  pseudonym?: string;
  department_name?: string;
  department?: string;
};

function empName(e: EmpRow) {
  return (
    e.pseudonym ||
    [e.first_name, e.middle_name, e.last_name].filter(Boolean).join(" ").trim() ||
    String(e.employee_code || e.id)
  );
}

function nextMonthYm() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function LoanAdvanceHubInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = (searchParams?.get("tab") || "new").toLowerCase();
  const tab: HubTab =
    tabParam === "requests" || tabParam === "register" || tabParam === "employees"
      ? tabParam
      : "new";

  const [registerSub, setRegisterSub] = useState<RegisterSub>("loan");
  const [employees, setEmployees] = useState<EmpRow[]>([]);
  const [empLoading, setEmpLoading] = useState(false);
  const [employeeId, setEmployeeId] = useState("");
  const [type, setType] = useState<"advance" | "loan">("advance");
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("3");
  const [startMonth, setStartMonth] = useState(nextMonthYm);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [empSearch, setEmpSearch] = useState("");

  const setTab = useCallback(
    (next: HubTab) => {
      const q = new URLSearchParams(searchParams?.toString() || "");
      q.set("tab", next);
      router.replace(`?${q.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const loadEmployees = useCallback(async () => {
    setEmpLoading(true);
    try {
      const res = await fetch("/api/employee-list", { cache: "no-store" });
      const data = await res.json();
      const list = Array.isArray(data?.employees)
        ? data.employees
        : Array.isArray(data)
          ? data
          : [];
      setEmployees(list);
    } catch {
      setEmployees([]);
    } finally {
      setEmpLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  const selected = useMemo(
    () => employees.find((e) => String(e.id) === String(employeeId)) || null,
    [employees, employeeId],
  );

  const installmentAmt = useMemo(() => {
    if (type !== "loan") return "";
    const a = Number(amount);
    const n = Math.max(1, Math.floor(Number(installments) || 0));
    if (!Number.isFinite(a) || a <= 0) return "";
    return (Math.round((a / n) * 100) / 100).toFixed(2);
  }, [type, amount, installments]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg({});
    if (!selected) {
      setMsg({ err: "Select an employee." });
      return;
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMsg({ err: "Enter a valid amount (PKR)." });
      return;
    }
    setSubmitting(true);
    try {
      if (type === "advance") {
        const month = new Date().toISOString().slice(0, 7);
        const res = await fetch("/api/advance-salary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            employee_id: selected.id,
            employee_name: empName(selected),
            pseudonym: selected.pseudonym || null,
            department: selected.department_name || selected.department || "",
            advance_amount: String(amt),
            month,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.success === false) {
          throw new Error(data?.error || data?.message || "Advance save failed");
        }
        setMsg({
          ok: `Salary advance of PKR ${amt.toLocaleString()} saved for ${empName(selected)}.`,
        });
      } else {
        const n = Math.max(1, Math.floor(Number(installments) || 0));
        const res = await fetch("/api/loan-installments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            employee_id: Number(selected.id),
            loan_amount: amt,
            installments: n,
            start_month: startMonth,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.success === false) {
          throw new Error(data?.error || data?.message || "Loan save failed");
        }
        setMsg({
          ok: `Loan of PKR ${amt.toLocaleString()} (${n} installments) saved for ${empName(selected)}.`,
        });
      }
      setAmount("");
      setReason("");
      setInstallments("3");
    } catch (err: unknown) {
      setMsg({ err: err instanceof Error ? err.message : "Submit failed" });
    } finally {
      setSubmitting(false);
    }
  };

  const filteredEmps = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => {
      const blob = [
        e.employee_code,
        e.first_name,
        e.middle_name,
        e.last_name,
        e.pseudonym,
        e.department_name,
        e.department,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [employees, empSearch]);

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <p className={styles.eyebrow}>
          <span className={styles.eyebrowDot} aria-hidden />
          Payroll
        </p>
        <h1 className={styles.heroTitle}>Loan &amp; Advance</h1>
        <p className={styles.heroSub}>
          HR / Admin view: create requests on behalf of employees, review approvals, and manage
          the loan &amp; advance register.
        </p>
        <div className={styles.viewChip}>
          Viewing as: <strong>HR (Owner)</strong>
          <span aria-hidden>·</span>
          Data saved in HRM database
        </div>
      </header>

      <nav className={styles.dashTabs} aria-label="Loan & Advance sections">
        {(
          [
            ["new", "New Request"],
            ["requests", "Requests"],
            ["register", "Register"],
            ["employees", "Employees"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`${styles.dashTab} ${tab === id ? styles.dashTabActive : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "new" && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>New request</h2>
          <p className={styles.panelHint}>
            HR enters it on behalf of the employee. Choose type (salary advance or loan), amount in
            PKR, and submit.
          </p>
          {msg.ok && <p className={styles.msgOk}>{msg.ok}</p>}
          {msg.err && <p className={styles.msgErr}>{msg.err}</p>}
          <form onSubmit={onSubmit}>
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="la-emp">
                  Employee
                </label>
                <select
                  id="la-emp"
                  className={styles.select}
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  disabled={empLoading}
                  required
                >
                  <option value="">{empLoading ? "Loading…" : "Select employee…"}</option>
                  {employees.map((e) => (
                    <option key={String(e.id)} value={String(e.id)}>
                      {e.employee_code || e.id} — {empName(e)}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Full name</label>
                <input
                  className={`${styles.input} ${styles.inputReadonly}`}
                  value={selected ? empName(selected) : ""}
                  readOnly
                  placeholder="Auto-filled"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Department</label>
                <input
                  className={`${styles.input} ${styles.inputReadonly}`}
                  value={
                    selected
                      ? String(selected.department_name || selected.department || "")
                      : ""
                  }
                  readOnly
                  placeholder="Auto-filled"
                />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Employee code</label>
                <input
                  className={`${styles.input} ${styles.inputReadonly}`}
                  value={selected ? String(selected.employee_code || selected.id) : ""}
                  readOnly
                  placeholder="e.g. EMP-014"
                />
              </div>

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
                  Notes / reason
                </label>
                <textarea
                  id="la-reason"
                  className={styles.textarea}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Optional notes for this request…"
                />
              </div>
            </div>
            <div className={styles.actions}>
              <button type="submit" className={styles.btnPrimary} disabled={submitting}>
                {submitting ? "Submitting…" : "Submit application"}
              </button>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => {
                  setEmployeeId("");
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
      )}

      {tab === "requests" && (
        <section className={styles.embedWrap}>
          <AdminFinancialRequestsPage />
        </section>
      )}

      {tab === "register" && (
        <section>
          <div className={styles.subTabs}>
            <button
              type="button"
              className={`${styles.subTab} ${registerSub === "loan" ? styles.subTabActive : ""}`}
              onClick={() => setRegisterSub("loan")}
            >
              Loan register
            </button>
            <button
              type="button"
              className={`${styles.subTab} ${registerSub === "advance" ? styles.subTabActive : ""}`}
              onClick={() => setRegisterSub("advance")}
            >
              Advance register
            </button>
          </div>
          <div className={styles.embedWrap}>
            {registerSub === "loan" ? <LoanPage /> : <AdvancePage />}
          </div>
        </section>
      )}

      {tab === "employees" && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Employees</h2>
          <p className={styles.panelHint}>
            Quick lookup for payroll staff. Open Register to manage loan / advance balances.
          </p>
          <div className={styles.filters}>
            <input
              className={styles.input}
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              placeholder="Search code, name, department…"
            />
            <button type="button" className={styles.btnGhost} onClick={() => void loadEmployees()}>
              Refresh
            </button>
          </div>
          {empLoading ? (
            <p className={styles.muted}>Loading employees…</p>
          ) : filteredEmps.length === 0 ? (
            <p className={styles.muted}>No employees match.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Department</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEmps.slice(0, 200).map((e) => (
                    <tr key={String(e.id)}>
                      <td>{e.employee_code || e.id}</td>
                      <td>{empName(e)}</td>
                      <td>{e.department_name || e.department || "—"}</td>
                      <td>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          onClick={() => {
                            setEmployeeId(String(e.id));
                            setTab("new");
                          }}
                        >
                          New request
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {filteredEmps.length > 200 && (
            <p className={styles.muted}>Showing first 200. Refine search to narrow.</p>
          )}
        </section>
      )}
    </div>
  );
}

export default function LoanAdvancePage() {
  return (
    <OptionalAdminShell>
      <Suspense
        fallback={
          <div className={styles.page}>
            <p className={styles.muted}>Loading Loan &amp; Advance…</p>
          </div>
        }
      >
        <LoanAdvanceHubInner />
      </Suspense>
    </OptionalAdminShell>
  );
}
