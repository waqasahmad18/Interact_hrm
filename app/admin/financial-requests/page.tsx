"use client";

import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import React, { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import adminStyles from "../admin-page.module.css";
import LoanAdvanceRequestsTable from "@/app/components/LoanAdvanceRequestsTable";
import LoanAdvanceRegisterPanel, {
  type RegisterRow,
  type RegisterSummary,
} from "@/app/components/LoanAdvanceRegisterPanel";
import { toastError } from "@/lib/app-toast";
import styles from "./financial-requests.module.css";

type Tab = "requests" | "register" | "employees";

function tabFromQuery(raw: string | null): Tab {
  const t = String(raw || "").trim().toLowerCase();
  // "history" opens Employees History (last tab)
  if (t === "history") return "employees";
  if (t === "requests" || t === "register" || t === "employees") return t;
  return "register";
}

type EmpAgg = {
  employee_id: string;
  employee_name: string;
  pseudonym: string | null;
  department_name: string | null;
  employment_status: string | null;
  loanCount: number;
  advanceCount: number;
  requestedTotal: number;
  approvedTotal: number;
  remaining: number;
  pending: number;
  lastStatus: string;
  /** Latest request timestamp (ISO / DB). */
  latestRequestedAt: string | null;
  /** Latest approval timestamp (ISO / DB). */
  latestApprovedAt: string | null;
};

const KARACHI_TZ = "Asia/Karachi";

function fmtMoney(n: number) {
  return `PKR ${Number(n || 0).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`;
}

function fmtKarachiDate(raw: string | null | undefined) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    timeZone: KARACHI_TZ,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function fmtKarachiDateTime(raw: string | null | undefined) {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone: KARACHI_TZ,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function isLater(a: string | null | undefined, b: string | null | undefined) {
  if (!a) return false;
  if (!b) return true;
  const ta = new Date(a).getTime();
  const tb = new Date(b).getTime();
  if (Number.isNaN(ta)) return false;
  if (Number.isNaN(tb)) return true;
  return ta >= tb;
}

export default function AdminFinancialRequestsPage() {
  const searchParams = useSearchParams();
  const [tab, setTab] = React.useState<Tab>(() =>
    tabFromQuery(searchParams?.get("tab") ?? null),
  );
  const [registerRows, setRegisterRows] = React.useState<RegisterRow[]>([]);
  const [summary, setSummary] = React.useState<RegisterSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [processingId, setProcessingId] = React.useState<number | null>(null);
  const [viewerId, setViewerId] = React.useState("");
  const [decidedByName, setDecidedByName] = React.useState("Admin");
  const [empSearch, setEmpSearch] = React.useState("");
  const [empDepartment, setEmpDepartment] = React.useState("");
  const [empCategory, setEmpCategory] = React.useState<"all" | "loan" | "advance">(
    "all",
  );
  const [empStatus, setEmpStatus] = React.useState<"all" | "pending" | "remaining">(
    "all",
  );
  const [allDepartments, setAllDepartments] = React.useState<string[]>([]);

  React.useEffect(() => {
    setTab(tabFromQuery(searchParams?.get("tab") ?? null));
  }, [searchParams]);

  React.useEffect(() => {
    fetch("/api/departments", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (!data?.success || !Array.isArray(data.departments)) return;
        const names = data.departments
          .map((d: { name?: string }) => String(d.name || "").trim())
          .filter(Boolean)
          .sort((a: string, b: string) => a.localeCompare(b));
        setAllDepartments([...new Set(names)] as string[]);
      })
      .catch(() => setAllDepartments([]));
  }, []);

  const fetchAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        company: "1",
        ts: String(Date.now()),
      });
      if (viewerId) qs.set("viewerId", viewerId);
      const res = await fetch(`/api/financial-requests?${qs}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.success) {
        const list = (data.requests || []) as RegisterRow[];
        setRegisterRows(list);
        setSummary(data.summary || null);
      }
    } finally {
      setLoading(false);
    }
  }, [viewerId]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const id =
      localStorage.getItem("employeeId") ||
      localStorage.getItem("loginId") ||
      "admin";
    const name =
      localStorage.getItem("employeeName") ||
      localStorage.getItem("loginId") ||
      "Admin";
    setViewerId(id);
    setDecidedByName(name);
  }, []);

  React.useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${window.location.host}/api/ws`);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data.toString());
        if (msg?.type === "financial_request_update") void fetchAll();
      } catch {
        /* ignore */
      }
    };
    return () => ws.close();
  }, [fetchAll]);

  const employees = useMemo(() => {
    const map = new Map<string, EmpAgg>();
    for (const r of registerRows) {
      const id = String(r.employee_id || "").trim();
      if (!id) continue;
      const cur = map.get(id) || {
        employee_id: id,
        employee_name: r.employee_name || "Employee",
        pseudonym: r.pseudonym || null,
        department_name: r.department_name || null,
        employment_status: r.employment_status || null,
        loanCount: 0,
        advanceCount: 0,
        requestedTotal: 0,
        approvedTotal: 0,
        remaining: 0,
        pending: 0,
        lastStatus: r.status,
        latestRequestedAt: null,
        latestApprovedAt: null,
      };
      cur.employee_name = r.employee_name || cur.employee_name;
      cur.pseudonym = r.pseudonym || cur.pseudonym;
      cur.department_name = r.department_name || cur.department_name;
      cur.employment_status = r.employment_status || cur.employment_status;
      cur.requestedTotal += Number(r.amount) || 0;
      if (String(r.request_type) === "loan") cur.loanCount += 1;
      if (String(r.request_type) === "advance") cur.advanceCount += 1;
      if (isLater(r.requested_at, cur.latestRequestedAt)) {
        cur.latestRequestedAt = r.requested_at || cur.latestRequestedAt;
      }
      if (String(r.status) === "approved") {
        cur.approvedTotal += Number(r.approved_amount ?? r.amount) || 0;
        cur.remaining = Math.max(
          cur.remaining,
          Number(r.remaining_amount) || 0,
        );
        if (isLater(r.decision_at, cur.latestApprovedAt)) {
          cur.latestApprovedAt = r.decision_at || cur.latestApprovedAt;
        }
      }
      if (String(r.status) === "pending") cur.pending += 1;
      cur.lastStatus = r.status;
      map.set(id, cur);
    }
    return [...map.values()].sort((a, b) =>
      a.employee_name.localeCompare(b.employee_name),
    );
  }, [registerRows]);

  const empDepartments = useMemo(() => {
    const fromRows = employees
      .map((e) => String(e.department_name || "").trim())
      .filter(Boolean);
    return [...new Set([...allDepartments, ...fromRows])].sort((a, b) =>
      a.localeCompare(b),
    );
  }, [allDepartments, employees]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter((e) => {
      if (empDepartment) {
        if (String(e.department_name || "").trim() !== empDepartment) return false;
      }
      if (empCategory === "loan" && !(e.loanCount > 0)) return false;
      if (empCategory === "advance" && !(e.advanceCount > 0)) return false;
      if (empStatus === "pending" && !(e.pending > 0)) return false;
      if (empStatus === "remaining" && !(e.remaining > 0)) return false;
      if (!q) return true;
      const blob = [
        e.employee_id,
        e.employee_name,
        e.pseudonym,
        e.department_name,
      ]
        .map((x) => String(x || "").toLowerCase())
        .join(" ");
      return blob.includes(q);
    });
  }, [employees, empSearch, empDepartment, empCategory, empStatus]);

  const empFiltersActive = Boolean(
    empSearch.trim() ||
      empDepartment ||
      empCategory !== "all" ||
      empStatus !== "all",
  );

  const clearEmpFilters = () => {
    setEmpSearch("");
    setEmpDepartment("");
    setEmpCategory("all");
    setEmpStatus("all");
  };

  const handleAction = async (
    id: number,
    status: "approved" | "rejected",
    ceoRemarks: string,
  ) => {
    setProcessingId(id);
    try {
      const res = await fetch("/api/financial-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          status,
          asAdmin: true,
          viewerId: viewerId || "admin",
          decidedByName: decidedByName || "Admin",
          ceo_remarks: ceoRemarks,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Action failed");
        return;
      }
      void fetchAll();
    } catch {
      toastError("Action failed");
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <OptionalAdminShell>
      <div className={adminStyles.page}>
        <div className={adminStyles.inner}>
          <h1 className={adminStyles.title}>Loan &amp; Advance</h1>
          <p className={adminStyles.subtitle}>
            Company register — requests, approvals, and remaining balances.
          </p>

          <div className={adminStyles.tabRow} role="tablist" aria-label="Loan & Advance">
            {(
              [
                ["requests", "Requests"],
                ["register", "Register"],
                ["employees", "Employees History"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`${adminStyles.tabBtn} ${
                  tab === key ? adminStyles.tabBtnActive : ""
                }`}
                onClick={() => {
                  setTab(key);
                  if (typeof window !== "undefined") {
                    const url = new URL(window.location.href);
                    url.searchParams.set("tab", key);
                    window.history.replaceState({}, "", url.toString());
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={styles.tabBody}>
            {tab === "requests" ? (
              <LoanAdvanceRequestsTable
                title="Requests"
                rows={registerRows}
                loading={loading}
                canApprove
                processingId={processingId}
                emptyHint="No loan or advance requests yet."
                onApprove={(id, remarks) =>
                  handleAction(id, "approved", remarks)
                }
                onReject={(id, remarks) =>
                  handleAction(id, "rejected", remarks)
                }
              />
            ) : null}

            {tab === "register" ? (
              <LoanAdvanceRegisterPanel
                rows={registerRows}
                summary={summary}
                loading={loading}
                emptyHint="Nothing here yet."
                onChanged={() => void fetchAll()}
              />
            ) : null}

            {tab === "employees" ? (
              <section className={styles.empPanel}>
                <div className={styles.empHead}>
                  <div>
                    <h2 className={styles.empTitle}>Employees History</h2>
                    <p className={styles.empHint}>
                      Anyone who requested a loan or advance — with remaining
                      balance.
                    </p>
                  </div>
                </div>

                <div className={styles.filterBar}>
                  <div className={styles.searchWide}>
                    <label htmlFor="emp-hist-search">Search</label>
                    <input
                      id="emp-hist-search"
                      className={styles.filterInput}
                      type="search"
                      placeholder="name, pseudo, or id…"
                      value={empSearch}
                      onChange={(e) => setEmpSearch(e.target.value)}
                    />
                  </div>
                  <div className={styles.filterField}>
                    <label htmlFor="emp-hist-dept">Department</label>
                    <select
                      id="emp-hist-dept"
                      className={styles.filterSelect}
                      value={empDepartment}
                      onChange={(e) => setEmpDepartment(e.target.value)}
                    >
                      <option value="">All departments</option>
                      {empDepartments.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={styles.filterField}>
                    <label htmlFor="emp-hist-cat">Category</label>
                    <select
                      id="emp-hist-cat"
                      className={styles.filterSelect}
                      value={empCategory}
                      onChange={(e) =>
                        setEmpCategory(
                          e.target.value as "all" | "loan" | "advance",
                        )
                      }
                    >
                      <option value="all">Loans &amp; Advances</option>
                      <option value="loan">Loans</option>
                      <option value="advance">Advances</option>
                    </select>
                  </div>
                  <div className={styles.filterField}>
                    <label htmlFor="emp-hist-status">Status</label>
                    <select
                      id="emp-hist-status"
                      className={styles.filterSelect}
                      value={empStatus}
                      onChange={(e) =>
                        setEmpStatus(
                          e.target.value as "all" | "pending" | "remaining",
                        )
                      }
                    >
                      <option value="all">All</option>
                      <option value="pending">Has pending</option>
                      <option value="remaining">Has remaining</option>
                    </select>
                  </div>
                  {empFiltersActive ? (
                    <button
                      type="button"
                      className={styles.clearBtn}
                      onClick={clearEmpFilters}
                    >
                      Clear filters
                    </button>
                  ) : null}
                </div>

                {empFiltersActive ? (
                  <p className={styles.filterMeta}>
                    Showing {filteredEmployees.length} of {employees.length}{" "}
                    employee{employees.length === 1 ? "" : "s"}
                  </p>
                ) : null}

                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Employee ID</th>
                        <th>Name</th>
                        <th>Pseudo</th>
                        <th>Department</th>
                        <th>Requested Date</th>
                        <th>Approved Date &amp; Time</th>
                        <th>Loans</th>
                        <th>Advances</th>
                        <th>Approved total</th>
                        <th>Remaining</th>
                        <th>Pending</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading ? (
                        <tr>
                          <td colSpan={11} className={styles.empty}>
                            Loading…
                          </td>
                        </tr>
                      ) : filteredEmployees.length === 0 ? (
                        <tr>
                          <td colSpan={11} className={styles.empty}>
                            No employees with loan/advance activity yet.
                          </td>
                        </tr>
                      ) : (
                        filteredEmployees.map((e) => (
                          <tr key={e.employee_id}>
                            <td>{e.employee_id}</td>
                            <td>{e.employee_name}</td>
                            <td>{e.pseudonym || "—"}</td>
                            <td>{e.department_name || "—"}</td>
                            <td>{fmtKarachiDate(e.latestRequestedAt)}</td>
                            <td>{fmtKarachiDateTime(e.latestApprovedAt)}</td>
                            <td>{e.loanCount}</td>
                            <td>{e.advanceCount}</td>
                            <td>{fmtMoney(e.approvedTotal)}</td>
                            <td>{fmtMoney(e.remaining)}</td>
                            <td>{e.pending}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className={styles.empFooter}>
                  <span className={styles.meta}>
                    {filteredEmployees.length} employee
                    {filteredEmployees.length === 1 ? "" : "s"}
                  </span>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </OptionalAdminShell>
  );
}
