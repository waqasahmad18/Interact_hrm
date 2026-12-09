"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import { isAdminBrowserSession } from "@/lib/access-control/employee-shell";
import { toastError, toastSuccess } from "@/lib/app-toast";
import styles from "./recruitment.module.css";

type JobRow = {
  id: number;
  slug: string;
  title: string;
  company: string;
  location: string;
  min_experience_years: number;
  status: string;
  description?: string | null;
  requirements?: string | null;
  google_form_id?: string | null;
  google_form_url?: string | null;
  google_form_edit_url?: string | null;
  google_last_sync_at?: string | null;
  applications_total?: number;
  applications_best?: number;
  applications_discarded?: number;
};

type AppRow = {
  id: number;
  job_id: number;
  full_name: string;
  email: string;
  phone?: string | null;
  city?: string | null;
  location_text?: string | null;
  experience_years?: number | null;
  current_title?: string | null;
  resume_path?: string | null;
  resume_url?: string | null;
  resume_file_name?: string | null;
  match_status: string;
  match_score: number;
  match_notes?: string | null;
  created_at?: string;
  job_title?: string;
};

type TabId = "best_match" | "discarded" | "all" | "job";

function viewerHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const headers: Record<string, string> = {};
  const id = localStorage.getItem("employeeId") || "";
  const loginId = localStorage.getItem("loginId") || "";
  if (/^\d+$/.test(id)) {
    headers["x-employee-id"] = id;
    headers["x-hrm-employee-id"] = id;
  }
  if (loginId) headers["x-hrm-login-id"] = loginId;
  if (isAdminBrowserSession()) headers["x-hrm-portal"] = "admin";
  return headers;
}

function viewerId(): string {
  if (typeof window === "undefined") return "";
  const id = localStorage.getItem("employeeId") || "";
  return /^\d+$/.test(id) ? id : "";
}

export default function RecruitmentPage() {
  const [tab, setTab] = useState<TabId>("best_match");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [applications, setApplications] = useState<AppRow[]>([]);
  const [summary, setSummary] = useState({
    jobs_open: 0,
    applications: 0,
    best_match: 0,
    discarded: 0,
  });
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);

  const primaryJob = useMemo(
    () => jobs.find((j) => j.slug === "it-network-administrator") || jobs[0],
    [jobs],
  );

  const googleApplyUrl = primaryJob?.google_form_url || "";

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({ view: "overview" });
      const vid = viewerId();
      if (vid) params.set("viewerId", vid);
      if (q.trim()) params.set("q", q.trim());
      const res = await fetch(`/api/recruitment?${params}`, {
        cache: "no-store",
        headers: viewerHeaders(),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Could not load recruitment");
        setJobs([]);
        setApplications([]);
        return;
      }
      setCanManage(Boolean(data.canManage));
      setGoogleConfigured(Boolean(data.googleConfigured));
      setGoogleError(data.googleError ? String(data.googleError) : null);
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setApplications(Array.isArray(data.applications) ? data.applications : []);
      setSummary({
        jobs_open: data.summary?.jobs_open || 0,
        applications: data.summary?.applications || 0,
        best_match: data.summary?.best_match || 0,
        discarded: data.summary?.discarded || 0,
      });
    } catch {
      setError("Network error loading recruitment");
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (tab === "best_match") {
      return applications.filter((a) => a.match_status === "best_match");
    }
    if (tab === "discarded") {
      return applications.filter((a) => a.match_status === "discarded");
    }
    return applications;
  }, [applications, tab]);

  async function setMatch(id: number, match_status: "best_match" | "discarded") {
    setBusyId(id);
    try {
      const res = await fetch("/api/recruitment", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(),
        },
        body: JSON.stringify({
          id,
          match_status,
          viewerId: viewerId() || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Update failed");
        return;
      }
      toastSuccess("Updated");
      await load();
    } catch {
      toastError("Update failed");
    } finally {
      setBusyId(null);
    }
  }

  async function copyGoogleLink() {
    if (!googleApplyUrl) {
      toastError("Google Form URL not ready yet");
      return;
    }
    try {
      await navigator.clipboard.writeText(googleApplyUrl);
      toastSuccess("Google Form link copied (safe for LinkedIn)");
    } catch {
      toastError("Copy failed — select the link manually");
    }
  }

  async function createGoogleForm() {
    if (!primaryJob || formBusy) return;
    setFormBusy(true);
    try {
      const res = await fetch("/api/recruitment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(),
        },
        body: JSON.stringify({
          action: "create_google_form",
          job_id: primaryJob.id,
          viewerId: viewerId() || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Google Form create failed");
        return;
      }
      toastSuccess(
        data.created
          ? "Google Form created — copy link for LinkedIn"
          : "Google Form already linked",
      );
      await load();
    } catch {
      toastError("Google Form create failed");
    } finally {
      setFormBusy(false);
    }
  }

  async function syncGoogleForm() {
    if (!primaryJob || formBusy) return;
    setFormBusy(true);
    try {
      const res = await fetch("/api/recruitment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(),
        },
        body: JSON.stringify({
          action: "sync_google_form",
          job_id: primaryJob.id,
          viewerId: viewerId() || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Sync failed");
        return;
      }
      toastSuccess(
        `Synced: ${data.imported || 0} new, ${data.skipped || 0} already imported`,
      );
      await load();
    } catch {
      toastError("Sync failed");
    } finally {
      setFormBusy(false);
    }
  }

  return (
    <OptionalAdminShell>
      <div className={styles.page}>
        <header className={styles.topBar}>
          <div className={styles.topInner}>
            <p className={styles.eyebrow}>People · Hiring</p>
            <h1 className={styles.title}>Recruitment</h1>
            <p className={styles.subtitle}>
              LinkedIn pe Google Form URL lagao (HRM/staging URL expose nahi).
              Sync se applications yahan Best match / Discarded mein aati hain.
            </p>
          </div>
        </header>

        <div className={styles.inner}>
          <div className={styles.kpiRow}>
            <div className={styles.kpi}>
              <div className={styles.kpiLabel}>Open jobs</div>
              <div className={styles.kpiValue}>{summary.jobs_open}</div>
            </div>
            <div className={styles.kpi}>
              <div className={styles.kpiLabel}>Applications</div>
              <div className={styles.kpiValue}>{summary.applications}</div>
            </div>
            <div className={styles.kpi}>
              <div className={styles.kpiLabel}>Best match</div>
              <div className={styles.kpiValue}>{summary.best_match}</div>
            </div>
            <div className={styles.kpi}>
              <div className={styles.kpiLabel}>Discarded</div>
              <div className={styles.kpiValue}>{summary.discarded}</div>
            </div>
          </div>

          {error ? <p className={styles.error}>{error}</p> : null}

          {primaryJob ? (
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>{primaryJob.title}</h2>
              <p className={styles.muted}>
                {primaryJob.company} · {primaryJob.location} ·{" "}
                {primaryJob.min_experience_years}+ years · {primaryJob.status}
              </p>

              <p className={styles.muted} style={{ marginTop: 10 }}>
                <b>Public apply (Google Form only)</b> — LinkedIn / careers pe
                sirf yeh URL. Staging/HRM IP expose nahi hota.
              </p>
              <div className={styles.applyBox}>
                <input
                  className={styles.applyInput}
                  readOnly
                  value={
                    googleApplyUrl ||
                    "(Google Form not created yet — click Create Google Form)"
                  }
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={!googleApplyUrl}
                  onClick={() => void copyGoogleLink()}
                >
                  Copy Google link
                </button>
                {googleApplyUrl ? (
                  <a
                    className={`${styles.btn} ${styles.btnGhost}`}
                    href={googleApplyUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Google Form
                  </a>
                ) : null}
              </div>

              {canManage ? (
                <div className={styles.applyBox} style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={formBusy || Boolean(googleApplyUrl)}
                    onClick={() => void createGoogleForm()}
                  >
                    {formBusy
                      ? "Working…"
                      : googleApplyUrl
                        ? "Google Form ready"
                        : "Create Google Form"}
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnGhost}`}
                    disabled={formBusy || !googleApplyUrl}
                    onClick={() => void syncGoogleForm()}
                  >
                    Sync responses → HRM
                  </button>
                </div>
              ) : null}

              {!googleConfigured ? (
                <p className={styles.error} style={{ marginTop: 10 }}>
                  Google API credentials staging pe set nahi.{" "}
                  {googleError ||
                    "GOOGLE_RECRUITMENT_CREDENTIALS_JSON / _FILE add karein (Forms API service account)."}
                </p>
              ) : null}

              {primaryJob.google_last_sync_at ? (
                <p className={styles.muted} style={{ marginTop: 8 }}>
                  Last sync: {String(primaryJob.google_last_sync_at).slice(0, 19)}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className={styles.tabs}>
            {(
              [
                ["best_match", "Best match"],
                ["discarded", "Discarded"],
                ["all", "All applications"],
                ["job", "Job details"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`${styles.tab}${tab === id ? ` ${styles.tabOn}` : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={() => void load()}
            >
              Refresh
            </button>
          </div>

          {tab !== "job" ? (
            <div className={styles.toolbar}>
              <input
                className={styles.search}
                placeholder="Search name, email, phone, city…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
          ) : null}

          {loading ? <div className={styles.empty}>Loading…</div> : null}

          {!loading && tab === "job" && primaryJob ? (
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Job description</h2>
              <div className={styles.jobBody}>
                {primaryJob.description}
                {"\n\n"}
                {primaryJob.requirements}
              </div>
            </div>
          ) : null}

          {!loading && tab !== "job" ? (
            <div className={styles.card} style={{ padding: 0 }}>
              <div className={styles.tableWrap}>
                {filtered.length === 0 ? (
                  <div className={styles.empty}>No applications in this view.</div>
                ) : (
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Candidate</th>
                        <th>Location</th>
                        <th>Exp</th>
                        <th>Match</th>
                        <th>Resume</th>
                        <th>When</th>
                        {canManage ? <th>Action</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <b>{a.full_name}</b>
                            <div className={styles.muted}>{a.email}</div>
                            <div className={styles.muted}>
                              {a.phone || "—"}
                              {a.current_title ? ` · ${a.current_title}` : ""}
                            </div>
                          </td>
                          <td>
                            {a.location_text || a.city || "—"}
                            <div className={styles.muted}>{a.city || ""}</div>
                          </td>
                          <td>
                            {a.experience_years != null
                              ? `${a.experience_years} yrs`
                              : "—"}
                          </td>
                          <td>
                            <span
                              className={`${styles.badge} ${
                                a.match_status === "best_match"
                                  ? styles.badgeBest
                                  : styles.badgeDiscard
                              }`}
                            >
                              {a.match_status === "best_match"
                                ? "Best match"
                                : "Discarded"}
                            </span>
                            <div className={styles.muted}>
                              score {a.match_score}
                              {a.match_notes ? ` · ${a.match_notes}` : ""}
                            </div>
                          </td>
                          <td>
                            {a.resume_url || a.resume_path ? (
                              <a
                                href={a.resume_url || a.resume_path || "#"}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {a.resume_file_name || "Resume"}
                              </a>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className={styles.muted}>
                            {String(a.created_at || "").slice(0, 19)}
                          </td>
                          {canManage ? (
                            <td>
                              <div className={styles.actions}>
                                {a.match_status !== "best_match" ? (
                                  <button
                                    type="button"
                                    className={styles.miniBtn}
                                    disabled={busyId === a.id}
                                    onClick={() =>
                                      void setMatch(a.id, "best_match")
                                    }
                                  >
                                    Move to Best
                                  </button>
                                ) : null}
                                {a.match_status !== "discarded" ? (
                                  <button
                                    type="button"
                                    className={styles.miniBtn}
                                    disabled={busyId === a.id}
                                    onClick={() =>
                                      void setMatch(a.id, "discarded")
                                    }
                                  >
                                    Discard
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </OptionalAdminShell>
  );
}
