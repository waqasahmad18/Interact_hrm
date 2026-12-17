"use client";

import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import React from "react";
import Link from "next/link";
import adminStyles from "../admin-page.module.css";
import LoanAdvanceRequestsTable, {
  type LoanAdvanceRequestRow,
} from "@/app/components/LoanAdvanceRequestsTable";
import LoanAdvanceRegisterPanel, {
  type RegisterRow,
  type RegisterSummary,
} from "@/app/components/LoanAdvanceRegisterPanel";
import { toastError } from "@/lib/app-toast";
import laStyles from "@/app/employee-dashboard/loan-advance/loan-advance.module.css";

type Tab = "requests" | "register" | "employees";

export default function AdminFinancialRequestsPage() {
  const [tab, setTab] = React.useState<Tab>("register");
  const [requests, setRequests] = React.useState<LoanAdvanceRequestRow[]>([]);
  const [registerRows, setRegisterRows] = React.useState<RegisterRow[]>([]);
  const [summary, setSummary] = React.useState<RegisterSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [processingId, setProcessingId] = React.useState<number | null>(null);
  const [viewerId, setViewerId] = React.useState("");
  const [decidedByName, setDecidedByName] = React.useState("Admin");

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
          <p className={laStyles.heroSub} style={{ marginTop: 0 }}>
            Company register — requests, approvals, and remaining balances.
          </p>

          <nav className={laStyles.dashTabs} aria-label="Loan & Advance admin">
            <button
              type="button"
              className={`${laStyles.dashTab} ${tab === "requests" ? laStyles.dashTabActive : ""}`}
              onClick={() => setTab("requests")}
            >
              Requests
            </button>
            <button
              type="button"
              className={`${laStyles.dashTab} ${tab === "register" ? laStyles.dashTabActive : ""}`}
              onClick={() => setTab("register")}
            >
              Register
            </button>
            <button
              type="button"
              className={`${laStyles.dashTab} ${tab === "employees" ? laStyles.dashTabActive : ""}`}
              onClick={() => setTab("employees")}
            >
              Employees
            </button>
          </nav>

          {tab === "requests" ? (
            <LoanAdvanceRequestsTable
              title="Requests"
              rows={requests}
              loading={loading}
              canApprove
              processingId={processingId}
              emptyHint="Nothing here yet."
              onApprove={(id, remarks) => handleAction(id, "approved", remarks)}
              onReject={(id, remarks) => handleAction(id, "rejected", remarks)}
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
            <div className={laStyles.panel}>
              <h2 className={laStyles.panelTitle}>Employees</h2>
              <p className={laStyles.panelHint}>
                Open financial history for per-employee loans, advances, and
                recoveries. Use Loan / Advance registers for installment edits.
              </p>
              <div className={laStyles.actions}>
                <Link
                  href="/admin/employee-financial-history"
                  className={laStyles.btnPrimary}
                  style={{ textDecoration: "none", display: "inline-flex" }}
                >
                  Financial History
                </Link>
                <Link
                  href="/admin/loan"
                  className={laStyles.btnGhost}
                  style={{ textDecoration: "none", display: "inline-flex" }}
                >
                  Loan register
                </Link>
                <Link
                  href="/admin/advance"
                  className={laStyles.btnGhost}
                  style={{ textDecoration: "none", display: "inline-flex" }}
                >
                  Advance register
                </Link>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </OptionalAdminShell>
  );
}
