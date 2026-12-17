"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import styles from "./loan-advance.module.css";
import LoanAdvanceRequestsTable, {
  type LoanAdvanceRequestRow,
} from "@/app/components/LoanAdvanceRequestsTable";

type HierarchyPerson = {
  id: string;
  name: string;
  role?: string;
  jobTitle?: string | null;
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
  ceo_remarks?: string | null;
};

type DashTab = "new" | "requests";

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

  const [canViewInbox, setCanViewInbox] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [isDeptHeadCeo, setIsDeptHeadCeo] = useState(false);
  const [isHrViewer, setIsHrViewer] = useState(false);
  const [ownedChips, setOwnedChips] = useState<string[]>([]);
  /** false until role probe finishes — avoids New Request flash for CEOs */
  const [roleReady, setRoleReady] = useState(false);
  const [tab, setTab] = useState<DashTab>("new");

  const [type, setType] = useState<"advance" | "loan">("advance");
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState("3");
  const [startMonth, setStartMonth] = useState(nextMonthYm);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [inbox, setInbox] = useState<LoanAdvanceRequestRow[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [processingId, setProcessingId] = useState<number | null>(null);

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

  const loadInbox = useCallback(async (viewerId: string) => {
    if (!viewerId) {
      setInbox([]);
      return;
    }
    setInboxLoading(true);
    try {
      const qs = new URLSearchParams({
        inbox: "1",
        viewerId,
        ts: String(Date.now()),
      });
      const res = await fetch(`/api/financial-requests?${qs}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.success) {
        setCanViewInbox(Boolean(data.canViewInbox));
        setCanApprove(Boolean(data.canApprove));
        setIsDeptHeadCeo(Boolean(data.isDeptHeadCeo));
        setIsHrViewer(Boolean(data.isHrViewer));
        if (Array.isArray(data.ownedChips)) {
          setOwnedChips(data.ownedChips.map(String));
        }
        if (data.viewerName) setEmployeeName(String(data.viewerName));
        setInbox(data.requests || []);
      } else {
        setInbox([]);
      }
    } catch {
      setInbox([]);
    } finally {
      setInboxLoading(false);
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

  const probeInbox = useCallback(async (id: string) => {
    try {
      const qs = new URLSearchParams({
        inbox: "1",
        viewerId: id,
        ts: String(Date.now()),
      });
      const res = await fetch(`/api/financial-requests?${qs}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data?.success) {
        const view = Boolean(data.canViewInbox);
        const approve = Boolean(data.canApprove);
        setCanViewInbox(view);
        setCanApprove(approve);
        setIsDeptHeadCeo(Boolean(data.isDeptHeadCeo));
        setIsHrViewer(Boolean(data.isHrViewer));
        if (Array.isArray(data.ownedChips)) {
          setOwnedChips(data.ownedChips.map(String));
        }
        if (data.viewerName) setEmployeeName(String(data.viewerName));
        // Hierarchy CEO / HR: open straight on Requests (CEO: Requests only).
        if (view) {
          setTab("requests");
          setInbox(data.requests || []);
        } else {
          setTab("new");
        }
      } else {
        setTab("new");
      }
    } catch {
      setTab("new");
    } finally {
      setRoleReady(true);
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
      setRoleReady(true);
      return;
    }
    void loadHistory(id);
    void loadHierarchy(id);
    void probeInbox(id);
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
  }, [loadHistory, loadHierarchy, probeInbox]);

  useEffect(() => {
    if (!employeeId || !canViewInbox || tab !== "requests") return;
    void loadInbox(employeeId);
  }, [employeeId, canViewInbox, tab, loadInbox]);

  // CEO: Requests-only surface (no New Request form).
  const ceoRequestsOnly = canApprove && canViewInbox;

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
          installments:
            type === "loan"
              ? Math.max(1, Math.floor(Number(installments) || 0))
              : undefined,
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
              ceo && (!manager || ceo.id !== manager.id)
                ? `CEO: ${ceo.name}`
                : null,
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

  const handleAction = async (
    id: number,
    status: "approved" | "rejected",
    ceoRemarks: string,
  ) => {
    if (!employeeId) return;
    setProcessingId(id);
    try {
      const res = await fetch("/api/financial-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          status,
          viewerId: employeeId,
          ceo_remarks: ceoRemarks,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || "Action failed");
      }
      void loadInbox(employeeId);
    } catch (err: unknown) {
      setMsg({ err: err instanceof Error ? err.message : "Action failed" });
    } finally {
      setProcessingId(null);
    }
  };

  const sameBoss = Boolean(manager && ceo && manager.id === ceo.id);
  const roleChip = canViewInbox
    ? isDeptHeadCeo
      ? "CEO view"
      : isHrViewer
        ? "HR view"
        : "Inbox view"
    : "Requesting as";

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <p className={styles.eyebrow}>
          <span className={styles.eyebrowDot} aria-hidden />
          Requests
        </p>
        <h1 className={styles.heroTitle}>Loan &amp; Advance</h1>
        {roleReady && !ceoRequestsOnly ? (
          <p className={styles.heroSub}>
            {canViewInbox
              ? "Request register."
              : "Submit a salary advance or loan."}
          </p>
        ) : null}
        {roleReady ? (
          <div className={styles.viewChip}>
            {roleChip}: <strong>{employeeName}</strong>
            {department ? (
              <>
                <span aria-hidden>·</span>
                {department}
              </>
            ) : null}
          </div>
        ) : null}
      </header>

      {!roleReady ? (
        <LoanAdvanceRequestsTable
          title="Requests"
          rows={[]}
          loading
          emptyHint="Loading…"
        />
      ) : (
        <>
      {!ceoRequestsOnly ? (
        <nav className={styles.dashTabs} aria-label="Loan & Advance">
          <button
            type="button"
            className={`${styles.dashTab} ${tab === "new" ? styles.dashTabActive : ""}`}
            onClick={() => setTab("new")}
          >
            New Request
          </button>
          {canViewInbox ? (
            <button
              type="button"
              className={`${styles.dashTab} ${tab === "requests" ? styles.dashTabActive : ""}`}
              onClick={() => setTab("requests")}
            >
              Requests
            </button>
          ) : null}
        </nav>
      ) : null}

      {(tab === "requests" && canViewInbox) || ceoRequestsOnly ? (
        <LoanAdvanceRequestsTable
          title="Requests"
          rows={inbox}
          loading={inboxLoading}
          canApprove={canApprove}
          processingId={processingId}
          emptyHint={
            canApprove
              ? ownedChips.length
                ? `No requests in your hierarchy yet (${ownedChips.join(" / ")} + reports).`
                : "No requests in your hierarchy yet."
              : "Nothing here yet."
          }
          onApprove={(id, remarks) => handleAction(id, "approved", remarks)}
          onReject={(id, remarks) => handleAction(id, "rejected", remarks)}
        />
      ) : (
        <>
          <section className={styles.hierarchyCard} aria-label="Approval hierarchy">
            {hierarchyLoading ? (
              <p className={styles.hierarchyLoading}>Loading manager / CEO…</p>
            ) : (
              <div className={styles.hierarchyGrid}>
                <div className={styles.hierarchyItem}>
                  <span className={styles.hierarchyLabel}>Manager</span>
                  <strong className={styles.hierarchyName}>
                    {personLabel(manager)}
                  </strong>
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
              Choose type, enter amount in PKR, and submit.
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
                      {row.requested_at
                        ? new Date(row.requested_at).toLocaleString()
                        : ""}
                      {row.ceo_remarks || row.admin_remark
                        ? ` · CEO: ${row.ceo_remarks || row.admin_remark}`
                        : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      {msg.err && tab === "requests" ? (
        <p className={styles.msgErr}>{msg.err}</p>
      ) : null}
        </>
      )}
    </div>
  );
}
