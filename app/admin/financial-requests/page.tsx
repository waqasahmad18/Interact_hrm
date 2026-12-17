"use client";

import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import React, { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import adminStyles from "../admin-page.module.css";
import LoanAdvanceRequestsTable, {
  type LoanAdvanceRequestRow,
} from "@/app/components/LoanAdvanceRequestsTable";
import LoanAdvanceRegisterPanel, {
  type RegisterRow,
  type RegisterSummary,
} from "@/app/components/LoanAdvanceRegisterPanel";
import { toastError } from "@/lib/app-toast";
import styles from "./financial-requests.module.css";

type Tab = "requests" | "register" | "employees";

function tabFromQuery(raw: string | null): Tab {
  const t = String(raw || "").trim().toLowerCase();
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
};

function fmtMoney(n: number) {
  return `PKR ${Number(n || 0).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`;
}

export default function AdminFinancialRequestsPage() {
  const searchParams = useSearchParams();
  const [tab, setTab] = React.useState<Tab>(() =>
    tabFromQuery(searchParams?.get("tab") ?? null),
  );
  const [requests, setRequests] = React.useState<LoanAdvanceRequestRow[]>([]);
  const [registerRows, setRegisterRows] = React.useState<RegisterRow[]>([]);
  const [summary, setSummary] = React.useState<RegisterSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [processingId, setProcessingId] = React.useState<number | null>(null);
  const [viewerId, setViewerId] = React.useState("");
  const [decidedByName, setDecidedByName] = React.useState("Admin");
  const [empSearch, setEmpSearch] = React.useState("");

  React.useEffect(() => {
    setTab(tabFromQuery(searchParams?.get("tab") ?? null));
  }, [searchParams]);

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
        setRequests(list.filter((r) => String(r.status) === "pending"));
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
      };
      cur.employee_name = r.employee_name || cur.employee_name;
      cur.pseudonym = r.pseudonym || cur.pseudonym;
      cur.department_name = r.department_name || cur.department_name;
      cur.employment_status = r.employment_status || cur.employment_status;
      cur.requestedTotal += Number(r.amount) || 0;
      if (String(r.request_type) === "loan") cur.loanCount += 1;
      if (String(r.request_type) === "advance") cur.advanceCount += 1;
      if (String(r.status) === "approved") {
        cur.approvedTotal += Number(r.approved_amount ?? r.amount) || 0;
        cur.remaining = Math.max(
          cur.remaining,
          Number(r.remaining_amount) || 0,
        );
      }
      if (String(r.status) === "pending") cur.pending += 1;
      cur.lastStatus = r.status;
      map.set(id, cur);
    }
    return [...map.values()].sort((a, b) =>
      a.employee_name.localeCompare(b.employee_name),
    );
  }, [registerRows]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => {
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
  }, [employees, empSearch]);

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
                ["employees", "Employees"],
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
                rows={requests}
                loading={loading}
                canApprove
                processingId={processingId}
                emptyHint="Nothing here yet."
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
              />
            ) : null}

            {tab === "employees" ? (
              <section className={styles.empPanel}>
                <div className={styles.empHead}>
                  <div>
                    <h2 className={styles.empTitle}>Employees with activity</h2>
                    <p className={styles.empHint}>
                      Anyone who requested a loan or advance — with remaining
                      balance.
                    </p>
                  </div>
                  <input
                    className={styles.empSearch}
                    type="search"
                    placeholder="Search name, pseudo, or id…"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                  />
                </div>

                <div className={styles.tableScroll}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Employee ID</th>
                        <th>Name</th>
                        <th>Pseudo</th>
                        <th>Department</th>
                        <th>Loans</th>
                        <th>Advances</th>
                        <th>Approved total</th>
                        <th>Remaining</th>
                        <th>Pending</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading ? (
                        <tr>
                          <td colSpan={10} className={styles.empty}>
                            Loading…
                          </td>
                        </tr>
                      ) : filteredEmployees.length === 0 ? (
                        <tr>
                          <td colSpan={10} className={styles.empty}>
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
                            <td>{e.loanCount}</td>
                            <td>{e.advanceCount}</td>
                            <td>{fmtMoney(e.approvedTotal)}</td>
                            <td>{fmtMoney(e.remaining)}</td>
                            <td>{e.pending}</td>
                            <td>
                              <Link
                                className={styles.linkBtn}
                                href={`/admin/employee-financial-history?employee_id=${encodeURIComponent(e.employee_id)}`}
                              >
                                History
                              </Link>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className={styles.empFooter}>
                  <Link href="/admin/loan" className={styles.linkBtn}>
                    Loan register
                  </Link>
                  <Link href="/admin/advance" className={styles.linkBtn}>
                    Advance register
                  </Link>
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
