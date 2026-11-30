"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BackToDashboard } from "../components/BackToDashboard";
import {
  employeeDisplayNameFromRecord,
  sanitizeEmployeeDisplayName,
} from "@/lib/employee-login-lookup";
import {
  BEREAVEMENT_ALLOWANCE,
  computeEncashment,
  ENCASH_MAX_DAYS,
  ENCASH_MIN_USED,
  formatLeaveLedgerDate,
  getLeaveCycleEndYmd,
  getLeaveCycleStartYmd,
} from "@/lib/leave-ledger";
import styles from "./leave-ledger.module.css";

type TabId = "overview" | "apply" | "requests";

type LeaveRow = {
  id: number;
  leave_category?: string;
  start_date?: string;
  end_date?: string;
  total_days?: number;
  status?: string;
  reason?: string;
  requested_at?: string;
};

function initials(name: string) {
  return name
    .replace(/\(.*\)/, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");
}

function fmtDays(n: number) {
  const x = Math.round(n * 10) / 10;
  return String(x);
}

function formatRange(from?: string, to?: string) {
  const a = formatLeaveLedgerDate(from);
  const b = formatLeaveLedgerDate(to);
  if (!from) return "—";
  if (!to || from === to) return a;
  return `${a} – ${b}`;
}

function titleCat(raw?: string) {
  const s = String(raw || "annual").toLowerCase();
  if (s === "bereavement") return "Bereavement";
  if (s === "maternity") return "Maternity";
  if (s === "paternity") return "Paternity";
  return "Annual";
}

function statusClass(status?: string) {
  const s = String(status || "").toLowerCase();
  if (s === "approved") return styles.badgeApproved;
  if (s === "rejected" || s === "cancelled") return styles.badgeRejected;
  return styles.badgePending;
}

export default function LeaveLedgerPage() {
  const [tab, setTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [pseudonym, setPseudonym] = useState("");
  const [department, setDepartment] = useState("");
  const [employmentStatus, setEmploymentStatus] = useState("Permanent");
  const [joinedDate, setJoinedDate] = useState<string | null>(null);
  const [annualAllowance, setAnnualAllowance] = useState(20);
  const [annualBalance, setAnnualBalance] = useState(20);
  const [annualUsed, setAnnualUsed] = useState(0);
  const [bereavementUsed, setBereavementUsed] = useState(0);
  const [bereavementBalance, setBereavementBalance] = useState(3);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);

  const load = useCallback(async () => {
    setError("");
    let empId = localStorage.getItem("employeeId") || "";
    let empName = sanitizeEmployeeDisplayName(
      localStorage.getItem("employeeName"),
      ""
    );
    let pseudo = String(localStorage.getItem("pseudonym") || "").trim();
    let dept =
      localStorage.getItem("department") ||
      localStorage.getItem("employeeDepartment") ||
      "";

    if (!empId) {
      const loginId = localStorage.getItem("loginId");
      if (loginId) {
        try {
          const res = await fetch(`/api/hrm_employees?employeeId=${loginId}`);
          const data = await res.json();
          if (data.success && data.employee) {
            const e = data.employee as Record<string, unknown>;
            empId = String(e.id || e.employee_id || loginId);
            empName = employeeDisplayNameFromRecord(e, empName || "Employee");
            pseudo = String(e.pseudonym || pseudo || "").trim();
            dept = String(
              e.department_name || e.department || dept || ""
            ).trim();
          }
        } catch {
          /* soft */
        }
      }
    }

    if (!empId) {
      setError("Employee session not found. Please sign in again.");
      setLoading(false);
      return;
    }

    setEmployeeId(empId);
    setEmployeeName(empName || `Employee ${empId}`);
    setPseudonym(pseudo);
    setDepartment(dept);

    try {
      const [balRes, leaveRes, empRes] = await Promise.all([
        fetch(`/api/leave-balance?employee_id=${encodeURIComponent(empId)}`, {
          cache: "no-store",
        }),
        fetch(
          `/api/leaves?employees=${encodeURIComponent(empId)}&viewerId=${encodeURIComponent(empId)}`,
          { cache: "no-store" }
        ),
        fetch(`/api/hrm_employees?employeeId=${encodeURIComponent(empId)}`, {
          cache: "no-store",
        }),
      ]);
      const bal = await balRes.json();
      const leaveData = await leaveRes.json();
      const empData = await empRes.json().catch(() => null);

      if (empData?.success && empData.employee) {
        const e = empData.employee as Record<string, unknown>;
        setEmployeeName(employeeDisplayNameFromRecord(e, empName || "Employee"));
        const p = String(e.pseudonym || "").trim();
        if (p) setPseudonym(p);
        const d = String(e.department_name || e.department || "").trim();
        if (d) setDepartment(d);
      }

      if (!bal.success) {
        setError(bal.error || "Could not load leave balance");
      } else {
        setEmploymentStatus(String(bal.employment_status || "Permanent"));
        setJoinedDate(bal.joinedDate ? String(bal.joinedDate).slice(0, 10) : null);
        setAnnualAllowance(Number(bal.annualAllowance) || 20);
        setAnnualBalance(Number(bal.annualBalance) || 0);
        setAnnualUsed(Number(bal.annualUsedDays) || 0);
        setBereavementUsed(Number(bal.bereavementUsedDays) || 0);
        setBereavementBalance(Number(bal.bereavementBalance) || 0);
      }

      const rows = Array.isArray(leaveData?.leaves)
        ? (leaveData.leaves as LeaveRow[])
        : [];
      setLeaves(rows);
    } catch {
      setError("Network error loading leave ledger");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cycleStart =
    getLeaveCycleStartYmd(joinedDate) ||
    null;
  const cycleEnd = getLeaveCycleEndYmd(joinedDate);

  const pendingPoolDays = useMemo(() => {
    return leaves
      .filter((l) => {
        const st = String(l.status || "").toLowerCase();
        if (st !== "pending") return false;
        const cat = String(l.leave_category || "annual").toLowerCase();
        return cat === "annual" || cat === "bereavement";
      })
      .reduce((s, l) => s + (Number(l.total_days) || 0), 0);
  }, [leaves]);

  const poolLeftDisplay = Math.max(0, annualBalance - pendingPoolDays);

  const encash = useMemo(
    () =>
      computeEncashment({
        employmentStatus,
        daysUsed: annualUsed + bereavementUsed,
        daysLeft: annualBalance,
        leaveCycleEndYmd: cycleEnd,
      }),
    [employmentStatus, annualUsed, bereavementUsed, annualBalance, cycleEnd]
  );

  const recent = useMemo(() => {
    return [...leaves]
      .sort((a, b) =>
        String(b.start_date || b.requested_at || "").localeCompare(
          String(a.start_date || a.requested_at || "")
        )
      )
      .slice(0, 4);
  }, [leaves]);

  const requestCount = leaves.length;

  const barAnnual = Math.min(100, (annualUsed / Math.max(1, annualAllowance)) * 100);
  const barBer = Math.min(
    100 - barAnnual,
    (bereavementUsed / Math.max(1, annualAllowance)) * 100
  );
  const barPend = Math.min(
    100 - barAnnual - barBer,
    (pendingPoolDays / Math.max(1, annualAllowance)) * 100
  );

  const leftClass =
    poolLeftDisplay < 2 ? styles.low : poolLeftDisplay < 5 ? styles.mid : "";

  const statusBadge =
    encash.status === "eligible" ? (
      <span className={`${styles.badge} ${styles.badgeOk}`}>Eligible</span>
    ) : encash.status === "not_permanent" ? (
      <span className={`${styles.badge} ${styles.badgeMuted}`}>Not permanent</span>
    ) : (
      <span className={`${styles.badge} ${styles.badgeWarn}`}>Not yet eligible</span>
    );

  const empStatusLabel =
    employmentStatus === "Probation" ? "Probation" : "Confirmed";

  if (loading) {
    return (
      <div className={styles.page}>
        <BackToDashboard />
        <div className={styles.loading}>Loading leave ledger…</div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <BackToDashboard />
      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          className={`${styles.tab}${tab === "overview" ? ` ${styles.tabOn}` : ""}`}
          aria-selected={tab === "overview"}
          onClick={() => setTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          className={`${styles.tab}${tab === "apply" ? ` ${styles.tabOn}` : ""}`}
          aria-selected={tab === "apply"}
          onClick={() => setTab("apply")}
        >
          Apply for leave
        </button>
        <button
          type="button"
          role="tab"
          className={`${styles.tab}${tab === "requests" ? ` ${styles.tabOn}` : ""}`}
          aria-selected={tab === "requests"}
          onClick={() => setTab("requests")}
        >
          My requests
          <span className={styles.tabCount}>{requestCount}</span>
        </button>
      </div>

      <div className={styles.main}>
        {error ? <p className={styles.error}>{error}</p> : null}

        {tab === "overview" ? (
          <>
            <div className={`${styles.card} ${styles.hero}`}>
              <div className={styles.avatar} aria-hidden>
                {initials(employeeName) || "E"}
              </div>
              <div className={styles.heroText}>
                <p className={styles.welcome}>Welcome, {employeeName}</p>
                {pseudonym ? (
                  <p className={styles.pseudo}>{pseudonym}</p>
                ) : null}
                <p className={styles.meta}>
                  ID {employeeId}
                  {department ? ` · ${department}` : ""}
                  {joinedDate ? ` · Joined ${formatLeaveLedgerDate(joinedDate)}` : ""}
                </p>
              </div>
              <div className={styles.heroRight}>
                <span
                  className={`${styles.badge} ${
                    employmentStatus === "Probation"
                      ? styles.badgeWarn
                      : styles.badgeOk
                  }`}
                >
                  {empStatusLabel}
                </span>
                <div className={styles.cycleCap}>
                  Leave year {formatLeaveLedgerDate(cycleStart)} –{" "}
                  {formatLeaveLedgerDate(cycleEnd)}
                </div>
              </div>
            </div>

            <div className={`${styles.card} ${styles.poolCard}`}>
              <div className={styles.lbl}>Annual + bereavement pool</div>
              <div className={`${styles.big} ${leftClass}`}>
                {fmtDays(poolLeftDisplay)}
                <small> of {fmtDays(annualAllowance)} days left</small>
              </div>
              <div className={styles.bar} aria-hidden>
                <i className={styles.segAnnual} style={{ width: `${barAnnual}%` }} />
                <i
                  className={styles.segBereavement}
                  style={{ width: `${barBer}%` }}
                />
                <i className={styles.segPending} style={{ width: `${barPend}%` }} />
              </div>
              <div className={styles.cap}>
                Annual <b>{fmtDays(annualUsed)}</b>
                {" · "}
                Bereavement{" "}
                <b>
                  {fmtDays(bereavementUsed)}/{BEREAVEMENT_ALLOWANCE}
                </b>
                {" · "}
                Pending <b>{fmtDays(pendingPoolDays)}</b>
                {" · "}
                Bereavement left <b>{fmtDays(bereavementBalance)}</b>
              </div>
            </div>

            <div className={styles.two}>
              <div className={styles.card}>
                <div className={styles.lbl}>Year-end encashment</div>
                <div style={{ marginTop: 8 }}>
                  <div className={styles.row}>
                    <span>Status</span>
                    {statusBadge}
                  </div>
                  <div className={styles.row}>
                    <span>Days used (min {ENCASH_MIN_USED} needed)</span>
                    <b className={styles.mono}>{fmtDays(encash.daysUsed)}</b>
                  </div>
                  <div className={styles.row}>
                    <span>Encashable days (max {ENCASH_MAX_DAYS})</span>
                    <b className={styles.mono} style={{ color: "#2c8058" }}>
                      {fmtDays(encash.encashableDays)}
                    </b>
                  </div>
                  <div className={styles.row}>
                    <span>Forfeited at year end</span>
                    <b
                      className={`${styles.mono}${
                        encash.forfeitedAtYearEnd ? ` ${styles.low}` : ""
                      }`}
                    >
                      {fmtDays(encash.forfeitedAtYearEnd)}
                    </b>
                  </div>
                  <div className={styles.row}>
                    <span>Leave year closes in</span>
                    <b
                      className={`${styles.mono}${
                        encash.daysUntilClose <= 60 ? ` ${styles.mid}` : ""
                      }`}
                    >
                      {encash.daysUntilClose} days
                    </b>
                  </div>
                </div>
              </div>

              <div className={styles.card}>
                <div className={styles.lbl}>Recent requests</div>
                <div style={{ marginTop: 6 }}>
                  {recent.length === 0 ? (
                    <div className={styles.empty}>No requests yet.</div>
                  ) : (
                    recent.map((r) => (
                      <div key={r.id} className={styles.listItem}>
                        <div>
                          <b>
                            {titleCat(r.leave_category)} · {fmtDays(Number(r.total_days) || 0)}
                            d
                          </b>
                          <div className={styles.listDates}>
                            {formatRange(r.start_date, r.end_date)}
                          </div>
                        </div>
                        <span
                          className={`${styles.badge} ${statusClass(r.status)}`}
                        >
                          {String(r.status || "pending").replace(/^./, (c) =>
                            c.toUpperCase()
                          )}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </>
        ) : null}

        {tab === "apply" ? (
          <div className={`${styles.card} ${styles.placeholder}`}>
            Apply for leave — next. Overview is live; this tab will use the same
            Annual + Bereavement rules.
          </div>
        ) : null}

        {tab === "requests" ? (
          <div className={`${styles.card} ${styles.placeholder}`}>
            My requests list — next. Recent items already show on Overview.
          </div>
        ) : null}
      </div>
    </div>
  );
}
