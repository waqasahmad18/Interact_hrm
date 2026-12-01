"use client";

import React, { useEffect, useMemo, useState } from "react";
import styles from "./manage-leaves.module.css";
import leaveStyles from "../../leave/leave.module.css";
import { EmployeeTableNameCell } from "../../components/EmployeeTableNameCell";
import { useEmployeeDetailPopup } from "../../components/use-employee-detail-popup";
import {
  ENCASH_MAX_DAYS,
  computeEncashment,
  formatLeaveLedgerDate,
  getLeaveCycleEndYmd,
  getLeaveCycleStartYmd,
} from "@/lib/leave-ledger";
import { getDateStringInTimeZone, SERVER_TIMEZONE } from "@/lib/timezone";

type RawEmp = {
  id: number;
  first_name?: string;
  last_name?: string;
  employee_code?: string;
  employment_status?: string;
  joined_date?: string | Date | null;
  department_name?: string | null;
  annual_allowance?: number;
  annual_used?: number;
  annual_current_balance?: number;
  leave_cycle_start?: string | null;
  pseudonym?: string;
};

type EncashRow = {
  id: number;
  name: string;
  pseudonym: string;
  department: string;
  employmentStatus: string;
  dojYmd: string | null;
  cycleStart: string | null;
  cycleEnd: string | null;
  daysUsed: number;
  allowance: number;
  balance: number;
  status: "eligible" | "not_permanent";
  encashable: number;
  forfeited: number;
  daysUntilClose: number;
};

type EligibilityFilter = "all" | "eligible" | "not_permanent" | "year_end_soon";

function ymdFromUnknown(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return getDateStringInTimeZone(v, SERVER_TIMEZONE);
  }
  const s = String(v || "").trim();
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1] : null;
}

function asOfDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return new Date();
  return new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0),
  );
}

function fmtDays(n: number): string {
  const x = Math.round(n * 10) / 10;
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
}

function todayYmd(): string {
  return getDateStringInTimeZone(new Date(), SERVER_TIMEZONE);
}

export default function LeaveEncashmentPanel() {
  const { openFromRow, popup, getPhoto } = useEmployeeDetailPopup();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<EncashRow[]>([]);
  const [asOf, setAsOf] = useState(todayYmd);
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [eligibility, setEligibility] = useState<EligibilityFilter>("all");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const viewerId = String(localStorage.getItem("employeeId") || "").trim();
        const viewerQs = viewerId
          ? `&viewerId=${encodeURIComponent(viewerId)}`
          : "";
        const headers: HeadersInit = viewerId
          ? { "x-employee-id": viewerId, "x-hrm-employee-id": viewerId }
          : {};
        const [balRes, listRes] = await Promise.all([
          fetch(`/api/employee-leave-allowances?ts=${Date.now()}${viewerQs}`, {
            cache: "no-store",
            headers,
          }),
          fetch(`/api/employee-list?ts=${Date.now()}${viewerQs}`, {
            cache: "no-store",
            headers,
          }),
        ]);
        const balData = await balRes.json();
        const listData = await listRes.json().catch(() => null);
        if (cancelled) return;
        if (!balData?.success || !Array.isArray(balData.employees)) {
          setError(balData?.error || "Could not load leave balances");
          setRows([]);
          return;
        }

        const detailById = new Map<
          number,
          { pseudonym: string; department_name: string }
        >();
        const list = Array.isArray(listData?.employees)
          ? listData.employees
          : Array.isArray(listData)
            ? listData
            : [];
        for (const row of list) {
          const id = Number(row.id);
          if (!Number.isFinite(id)) continue;
          detailById.set(id, {
            pseudonym: String(row.pseudonym || "").trim(),
            department_name: String(row.department_name || "").trim(),
          });
        }

        const now = asOfDate(asOf);
        const next: EncashRow[] = (balData.employees as RawEmp[]).map((emp) => {
          const id = Number(emp.id);
          const detail = detailById.get(id);
          const name =
            `${String(emp.first_name || "").trim()} ${String(emp.last_name || "").trim()}`.trim() ||
            `Employee ${id}`;
          const dojYmd = ymdFromUnknown(emp.joined_date);
          const cycleStart =
            getLeaveCycleStartYmd(emp.joined_date || null, now) ||
            String(emp.leave_cycle_start || "").slice(0, 10) ||
            null;
          const cycleEnd = getLeaveCycleEndYmd(emp.joined_date || null, now);
          const balance = Math.max(0, Number(emp.annual_current_balance) || 0);
          const allowance = Math.max(0, Number(emp.annual_allowance) || 0);
          const daysUsed = Math.max(0, Number(emp.annual_used) || 0);
          const snap = computeEncashment({
            employmentStatus: emp.employment_status || "Permanent",
            daysLeft: balance,
            leaveCycleEndYmd: cycleEnd,
            now,
          });
          return {
            id,
            name,
            pseudonym:
              detail?.pseudonym ||
              String(emp.pseudonym || "").trim() ||
              "—",
            department:
              String(emp.department_name || "").trim() ||
              detail?.department_name ||
              "—",
            employmentStatus:
              String(emp.employment_status || "").trim() || "Permanent",
            dojYmd,
            cycleStart,
            cycleEnd,
            daysUsed,
            allowance,
            balance,
            status: snap.status,
            encashable: snap.encashableDays,
            forfeited: snap.forfeitedAtYearEnd,
            daysUntilClose: snap.daysUntilClose,
          };
        });

        next.sort((a, b) => {
          if (a.daysUntilClose !== b.daysUntilClose) {
            return a.daysUntilClose - b.daysUntilClose;
          }
          return a.name.localeCompare(b.name);
        });
        setRows(next);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Network error");
          setRows([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [asOf]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.department && r.department !== "—") set.add(r.department);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (department && r.department !== department) return false;
      if (eligibility === "eligible" && r.status !== "eligible") return false;
      if (eligibility === "not_permanent" && r.status !== "not_permanent") {
        return false;
      }
      if (
        eligibility === "year_end_soon" &&
        !(r.status === "eligible" && r.daysUntilClose <= 30)
      ) {
        return false;
      }
      if (!q) return true;
      const hay =
        `${r.id} ${r.name} ${r.pseudonym} ${r.department}`.toLowerCase();
      return hay.includes(q);
    });
  }, [rows, search, department, eligibility]);

  const stats = useMemo(() => {
    const eligible = filtered.filter((r) => r.status === "eligible");
    const notPermanent = filtered.filter((r) => r.status === "not_permanent");
    return {
      eligibleCount: eligible.length,
      daysToEncash: eligible.reduce((s, r) => s + r.encashable, 0),
      daysForfeited: eligible.reduce((s, r) => s + r.forfeited, 0),
      notEligibleCount: notPermanent.length,
      yearEndSoon: eligible.filter((r) => r.daysUntilClose <= 30).length,
      yearEndToday: eligible.filter((r) => r.daysUntilClose === 0).length,
    };
  }, [filtered]);

  return (
    <div className={styles.encashPage}>
      {popup}
      <h2 className={styles.encashTitle}>Leave encashment</h2>
      <p className={styles.encashSub}>
        Year-end encashment of unused annual leave, calculated per employee on
        their own working year (DOJ to the day before the next DOJ anniversary).
        Eligible staff are shown through their year-end last day.
      </p>

      <div className={styles.encashPolicy}>
        <div className={styles.encashPolicyGrid}>
          <div className={styles.encashPolicyCol}>
            <div className={styles.encashPolicyLbl}>Eligibility</div>
            <p>
              Permanent employees are eligible at working-year close. Probation
              staff are not encashed.
            </p>
          </div>
          <div className={styles.encashPolicyCol}>
            <div className={styles.encashPolicyLbl}>Encashment</div>
            <p>
              Remaining unused annual leave is encashed up to a maximum of{" "}
              <b>{ENCASH_MAX_DAYS}</b> days.
            </p>
          </div>
          <div className={styles.encashPolicyCol}>
            <div className={styles.encashPolicyLbl}>Forfeiture</div>
            <p>
              Unused leave above <b>{ENCASH_MAX_DAYS}</b> days is forfeited —
              neither encashed nor carried forward.
            </p>
          </div>
        </div>
        <div className={styles.encashPolicyFoot}>
          Policy: max {ENCASH_MAX_DAYS} days encash at year end · Owner: Human
          Resources
        </div>
      </div>

      <div className={styles.encashCards}>
        <div className={styles.encashCard}>
          <div className={styles.encashCardVal}>{stats.eligibleCount}</div>
          <div className={styles.encashCardLbl}>Eligible employees</div>
          <div className={styles.encashCardHint}>
            Permanent · {stats.yearEndToday} at year end today ·{" "}
            {stats.yearEndSoon} within 30 days
          </div>
        </div>
        <div className={styles.encashCard}>
          <div className={styles.encashCardVal}>
            {fmtDays(stats.daysToEncash)}
          </div>
          <div className={styles.encashCardLbl}>Days to encash</div>
          <div className={styles.encashCardHint}>
            Capped at {ENCASH_MAX_DAYS} per employee
          </div>
        </div>
        <div className={styles.encashCard}>
          <div className={`${styles.encashCardVal} ${styles.encashCardValWarn}`}>
            {fmtDays(stats.daysForfeited)}
          </div>
          <div className={styles.encashCardLbl}>Days forfeited</div>
          <div className={styles.encashCardHint}>
            Unused above the {ENCASH_MAX_DAYS}-day cap
          </div>
        </div>
        <div className={styles.encashCard}>
          <div className={styles.encashCardVal}>{stats.notEligibleCount}</div>
          <div className={styles.encashCardLbl}>Not eligible</div>
          <div className={styles.encashCardHint}>On probation</div>
        </div>
      </div>

      <div className={styles.encashToolbar}>
        <label className={styles.encashAsOf}>
          <span>Calculate as of</span>
          <input
            type="date"
            value={asOf}
            onChange={(e) => setAsOf(e.target.value || todayYmd())}
          />
        </label>
        <div className={leaveStyles.searchWrap}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            type="search"
            className={leaveStyles.toolbarSearch}
            placeholder="Search by name, pseudo name, or ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
          />
        </div>
        <select
          className={styles.encashSelect}
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
          aria-label="Department"
        >
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          className={styles.encashSelect}
          value={eligibility}
          onChange={(e) =>
            setEligibility(e.target.value as EligibilityFilter)
          }
          aria-label="Eligibility"
        >
          <option value="all">All eligibility</option>
          <option value="eligible">Eligible</option>
          <option value="year_end_soon">Year ending (≤30 days)</option>
          <option value="not_permanent">Not permanent</option>
        </select>
      </div>

      {error ? <div className={styles.encashError}>{error}</div> : null}

      <div className={styles.encashTableWrap}>
        <table className={styles.encashTable}>
          <thead>
            <tr>
              <th>ID</th>
              <th>Employee</th>
              <th>Department</th>
              <th>Working year</th>
              <th>Days used</th>
              <th>Balance</th>
              <th>Eligibility</th>
              <th>Encashable</th>
              <th>Forfeited</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={9} className={styles.encashEmpty}>
                  Loading encashment…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className={styles.encashEmpty}>
                  No employees match these filters.
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const usedPct =
                  r.allowance > 0
                    ? Math.min(
                        100,
                        Math.round((r.daysUsed / r.allowance) * 100),
                      )
                    : 0;
                const yearEndSoon =
                  r.status === "eligible" && r.daysUntilClose <= 30;
                const yearEndToday =
                  r.status === "eligible" && r.daysUntilClose === 0;
                return (
                  <tr
                    key={r.id}
                    className={
                      yearEndToday
                        ? styles.encashRowToday
                        : yearEndSoon
                          ? styles.encashRowSoon
                          : undefined
                    }
                  >
                    <td className={styles.encashMono}>{r.id}</td>
                    <td>
                      <EmployeeTableNameCell
                        name={r.name}
                        employeeId={r.id}
                        photo={getPhoto(r.id)}
                        onOpen={() =>
                          openFromRow({
                            employee_id: r.id,
                            employee_name: r.name,
                            first_name: r.name.split(" ")[0] || r.name,
                            last_name: r.name.split(" ").slice(1).join(" "),
                            pseudonym: r.pseudonym === "—" ? "" : r.pseudonym,
                            department_name: r.department,
                          })
                        }
                      />
                      {r.pseudonym && r.pseudonym !== "—" ? (
                        <div className={leaveStyles.pseudoLine}>{r.pseudonym}</div>
                      ) : null}
                    </td>
                    <td>{r.department}</td>
                    <td>
                      <div className={styles.encashYear}>
                        <div className={styles.encashDoj}>
                          DOJ {r.dojYmd || "—"}
                        </div>
                        <div className={styles.encashCycle}>
                          {formatLeaveLedgerDate(r.cycleStart)} –{" "}
                          {formatLeaveLedgerDate(r.cycleEnd)}
                        </div>
                        <div
                          className={`${styles.encashCountdown}${
                            yearEndToday
                              ? ` ${styles.encashCountdownToday}`
                              : yearEndSoon
                                ? ` ${styles.encashCountdownHot}`
                                : ""
                          }`}
                        >
                          {r.cycleEnd
                            ? yearEndToday
                              ? "Year end today — eligible"
                              : `${r.daysUntilClose} day${
                                  r.daysUntilClose === 1 ? "" : "s"
                                } to year end`
                            : "—"}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className={styles.encashUsed}>
                        <div className={styles.encashUsedBar}>
                          <span style={{ width: `${usedPct}%` }} />
                        </div>
                        <div className={styles.encashUsedLbl}>
                          {fmtDays(r.daysUsed)} used / {fmtDays(r.allowance)}{" "}
                          allowance
                        </div>
                      </div>
                    </td>
                    <td className={styles.encashMono}>
                      <b>{fmtDays(r.balance)}d</b>
                    </td>
                    <td>
                      {r.status === "eligible" ? (
                        <span
                          className={`${styles.encashBadge} ${styles.encashBadgeOk}`}
                        >
                          Eligible
                        </span>
                      ) : (
                        <span
                          className={`${styles.encashBadge} ${styles.encashBadgeNo}`}
                        >
                          Not permanent
                        </span>
                      )}
                    </td>
                    <td className={styles.encashMono}>
                      {r.status === "eligible" ? (
                        <span className={styles.encashGreen}>
                          {fmtDays(r.encashable)}d
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={styles.encashMono}>
                      {r.status === "eligible" && r.forfeited > 0 ? (
                        <span className={styles.encashRed}>
                          {fmtDays(r.forfeited)}d
                        </span>
                      ) : r.status === "eligible" ? (
                        <span className={styles.encashMuted}>0d</span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
