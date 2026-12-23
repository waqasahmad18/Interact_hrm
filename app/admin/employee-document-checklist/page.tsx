"use client";

import React from "react";
import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import { showAppToast } from "@/lib/app-toast";
import { isAdminBrowserSession } from "@/lib/access-control/employee-shell";
import styles from "./checklist.module.css";

type DocStatus = "missing" | "submitted" | "approved" | "rejected";

type DocCell = {
  type: string;
  label: string;
  status: DocStatus;
  documentId: number | null;
  fileName: string | null;
  mimeType: string | null;
  reviewNote: string | null;
};

type Letter = {
  issued: boolean;
  documentId: number | null;
  fileName: string | null;
  mimeType: string | null;
  count: number;
};

type EmpRow = {
  id: number;
  name: string;
  employeeCode: string | null;
  department: string | null;
  docs: DocCell[];
  approvedCount: number;
  submittedCount: number;
  status: "complete" | "review" | "incomplete";
  hrLettersPending: boolean;
  contract: Letter;
  openingLetter: Letter;
  evaluation: Letter;
  warnings: Letter;
};

type FilterKey = "all" | "incomplete" | "review" | "complete" | "hr";
type SortKey = "name" | "ida" | "idd" | "prog";

type ViewerState = {
  title: string;
  subtitle: string;
  documentId: number;
  mimeType: string | null;
  employeeId: number;
  docType: string | null;
  canReview: boolean;
};

const PAGE_SIZE = 12;
const SHORT: Record<string, string> = {
  resume: "Resume",
  cnic_front: "CNIC front",
  cnic_back: "CNIC back",
  photo: "Photo",
  experience_letter: "Experience letter",
  degree: "Degree",
  utility_bill: "Utility bill",
};

const STATUS_LABEL: Record<DocStatus, string> = {
  missing: "Not uploaded",
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Sent back",
};

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "incomplete", label: "Incomplete" },
  { key: "review", label: "Needs review" },
  { key: "complete", label: "Complete" },
  { key: "hr", label: "HR letters pending" },
];

function viewerHeaders(viewerId: string): HeadersInit {
  return viewerId
    ? { "x-employee-id": viewerId, "x-hrm-employee-id": viewerId }
    : {};
}

function glyph(status: DocStatus) {
  if (status === "approved") return "✓";
  if (status === "submitted") return "●";
  if (status === "rejected") return "!";
  return "✗";
}

function cellClass(status: DocStatus) {
  if (status === "approved") return styles.approved;
  if (status === "submitted") return styles.submitted;
  if (status === "rejected") return styles.rejected;
  return styles.missing;
}

function previewUrl(documentId: number, loginId: string) {
  return `/api/employee-documents/${documentId}?action=preview&isHr=1&actorLogin=${encodeURIComponent(loginId)}`;
}

export default function EmployeeDocumentChecklistPage() {
  const [rows, setRows] = React.useState<EmpRow[]>([]);
  const [departments, setDepartments] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [q, setQ] = React.useState("");
  const [idq, setIdq] = React.useState("");
  const [dept, setDept] = React.useState("all");
  const [sort, setSort] = React.useState<SortKey>("name");
  const [filter, setFilter] = React.useState<FilterKey>("all");
  const [page, setPage] = React.useState(0);
  const [picked, setPicked] = React.useState<Record<number, true>>({});
  const [drawerId, setDrawerId] = React.useState<number | null>(null);
  const [viewer, setViewer] = React.useState<ViewerState | null>(null);
  const [rejectNote, setRejectNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const viewerId =
    typeof window !== "undefined"
      ? String(localStorage.getItem("employeeId") || "").trim()
      : "";
  const loginId =
    typeof window !== "undefined"
      ? localStorage.getItem("loginId") || localStorage.getItem("employeeLogin") || "hr"
      : "hr";

  const load = React.useCallback(async () => {
    const id =
      typeof window !== "undefined"
        ? String(localStorage.getItem("employeeId") || "").trim()
        : "";
    const admin = typeof window !== "undefined" && isAdminBrowserSession();
    if (!admin && !id) {
      setError("Login session not found. Please log in again.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const qs = id ? `?viewerId=${encodeURIComponent(id)}` : "";
      const res = await fetch(`/api/admin/employee-document-checklist${qs}`, {
        cache: "no-store",
        credentials: "same-origin",
        headers: viewerHeaders(id),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not load checklist");
      }
      setRows(Array.isArray(data.employees) ? data.employees : []);
      setDepartments(Array.isArray(data.departments) ? data.departments : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load checklist");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filtered = React.useMemo(() => {
    const nameQ = q.trim().toLowerCase();
    const idQ = idq.trim();
    const list = rows.filter((row) => {
      if (filter === "hr" && !row.hrLettersPending) return false;
      if (filter !== "all" && filter !== "hr" && row.status !== filter) return false;
      if (dept !== "all" && (row.department || "") !== dept) return false;
      if (nameQ && !row.name.toLowerCase().includes(nameQ)) return false;
      if (
        idQ &&
        !String(row.id).includes(idQ) &&
        !(row.employeeCode || "").toLowerCase().includes(idQ.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
    list.sort((a, b) => {
      if (sort === "idd") return b.id - a.id;
      if (sort === "ida") return a.id - b.id;
      if (sort === "prog") return a.approvedCount - b.approvedCount || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [rows, q, idq, dept, sort, filter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const selectedIds = Object.keys(picked).map(Number);
  const incompleteInFilter = filtered.filter((row) => row.status !== "complete");
  const drawer = rows.find((row) => row.id === drawerId) || null;

  React.useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  function clearFilters() {
    setQ("");
    setIdq("");
    setDept("all");
    setSort("name");
    setFilter("all");
    setPage(0);
  }

  function togglePick(id: number, on: boolean) {
    setPicked((prev) => {
      const next = { ...prev };
      if (on) next[id] = true;
      else delete next[id];
      return next;
    });
  }

  function openDoc(row: EmpRow, doc: DocCell) {
    if (!doc.documentId) {
      setDrawerId(row.id);
      return;
    }
    setRejectNote(doc.reviewNote || "");
    setViewer({
      title: doc.label,
      subtitle: `${row.name} · ID ${row.id} · ${STATUS_LABEL[doc.status]}`,
      documentId: doc.documentId,
      mimeType: doc.mimeType,
      employeeId: row.id,
      docType: doc.type,
      canReview: doc.status === "submitted",
    });
  }

  function openLetter(row: EmpRow, title: string, letter: Letter) {
    if (!letter.documentId) {
      setDrawerId(row.id);
      return;
    }
    setViewer({
      title,
      subtitle: `${row.name} · ID ${row.id}`,
      documentId: letter.documentId,
      mimeType: letter.mimeType,
      employeeId: row.id,
      docType: null,
      canReview: false,
    });
  }

  async function review(action: "approve" | "reject") {
    if (!viewer?.docType) return;
    if (action === "reject" && !rejectNote.trim()) {
      showAppToast({
        message: "Please enter a reason the employee will see.",
        variant: "error",
      });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/employee-required-documents", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(viewerId),
        },
        body: JSON.stringify({
          employeeId: viewer.employeeId,
          docType: viewer.docType,
          action,
          note: rejectNote.trim(),
          actorLogin: loginId,
          viewerId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Review failed");
      showAppToast({
        message: action === "approve" ? "Document approved." : "Sent back to employee.",
        variant: "success",
      });
      setViewer(null);
      await load();
    } catch (err) {
      showAppToast({
        message: err instanceof Error ? err.message : "Review failed",
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function remind(ids: number[]) {
    if (!ids.length) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/employee-document-checklist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(viewerId),
        },
        body: JSON.stringify({ employeeIds: ids, actorLogin: loginId, viewerId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Reminder failed");
      showAppToast({
        message: `Reminder saved for ${data.sent} employee${data.sent === 1 ? "" : "s"}.`,
        variant: "success",
      });
      setPicked({});
      await load();
    } catch (err) {
      showAppToast({
        message: err instanceof Error ? err.message : "Reminder failed",
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  const from = filtered.length ? safePage * PAGE_SIZE + 1 : 0;
  const to = Math.min(filtered.length, safePage * PAGE_SIZE + PAGE_SIZE);
  const allPagePicked =
    pageRows.length > 0 && pageRows.every((row) => picked[row.id]);

  return (
    <OptionalAdminShell>
      <div className={styles.page}>
        <div className={styles.inner}>
          <header className={styles.header}>
            <h1 className={styles.title}>Employee documents</h1>
            <p className={styles.subtitle}>
              Checklist of mandatory uploads. HR reviews each file and can remind employees who are still incomplete.
            </p>
          </header>

          <div className={styles.panel}>
            <div className={styles.toolbar}>
              <input
                className={styles.search}
                placeholder="Search by name"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(0);
                }}
              />
              <input
                className={`${styles.search} ${styles.idSearch}`}
                placeholder="Employee ID"
                value={idq}
                onChange={(e) => {
                  setIdq(e.target.value);
                  setPage(0);
                }}
              />
              <select
                className={styles.select}
                value={dept}
                onChange={(e) => {
                  setDept(e.target.value);
                  setPage(0);
                }}
              >
                <option value="all">All departments</option>
                {departments.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                className={styles.select}
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                <option value="name">Sort: Name</option>
                <option value="ida">Sort: ID low to high</option>
                <option value="idd">Sort: ID high to low</option>
                <option value="prog">Sort: Least complete</option>
              </select>
            </div>

            <div className={styles.chips}>
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`${styles.chip} ${filter === item.key ? styles.chipActive : ""}`}
                  onClick={() => {
                    setFilter(item.key);
                    setPage(0);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className={styles.bulk}>
              <button
                type="button"
                className={styles.btn}
                disabled={!selectedIds.length || busy}
                onClick={() => void remind(selectedIds)}
              >
                Remind selected ({selectedIds.length})
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={!incompleteInFilter.length || busy}
                onClick={() => void remind(incompleteInFilter.map((row) => row.id))}
              >
                Remind all {incompleteInFilter.length} incomplete in this filter
              </button>
              <button type="button" className={styles.btn} onClick={clearFilters}>
                Clear filters
              </button>
            </div>

            <p className={styles.legend}>
              ✓ Approved or issued · ● Waiting for review · ! Sent back · ✗ Missing. Click a mark to open the file.
            </p>

            {error ? <p className={styles.error}>{error}</p> : null}

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select page"
                        checked={allPagePicked}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setPicked((prev) => {
                            const next = { ...prev };
                            for (const row of pageRows) {
                              if (on) next[row.id] = true;
                              else delete next[row.id];
                            }
                            return next;
                          });
                        }}
                      />
                    </th>
                    <th className={styles.emp}>Employee</th>
                    {Object.values(SHORT).map((label) => (
                      <th key={label}>{label}</th>
                    ))}
                    <th>Done</th>
                    <th>Contract</th>
                    <th>Opening letter</th>
                    <th>Evaluation</th>
                    <th>Warnings</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={14} className={styles.empty}>
                        Loading checklist…
                      </td>
                    </tr>
                  ) : pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={14} className={styles.empty}>
                        No employees match these filters.
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.name}`}
                            checked={Boolean(picked[row.id])}
                            onChange={(e) => togglePick(row.id, e.target.checked)}
                          />
                        </td>
                        <td className={styles.emp}>
                          <button
                            type="button"
                            className={styles.empBtn}
                            onClick={() => setDrawerId(row.id)}
                          >
                            <span className={styles.empName}>{row.name}</span>
                            <span className={styles.empMeta}>
                              ID {row.id}
                              {row.department ? ` · ${row.department}` : ""}
                            </span>
                          </button>
                        </td>
                        {row.docs.map((doc) => (
                          <td key={doc.type}>
                            <button
                              type="button"
                              className={`${styles.cell} ${cellClass(doc.status)}`}
                              title={`${SHORT[doc.type] || doc.label}: ${STATUS_LABEL[doc.status]}`}
                              aria-label={`${SHORT[doc.type] || doc.label}: ${STATUS_LABEL[doc.status]}`}
                              onClick={() => openDoc(row, doc)}
                            >
                              {glyph(doc.status)}
                            </button>
                          </td>
                        ))}
                        <td className={styles.done}>
                          {row.approvedCount}/{row.docs.length || 7}
                        </td>
                        <td>
                          <LetterCell
                            letter={row.contract}
                            pendingMissing
                            label="Contract"
                            onOpen={() => openLetter(row, "Contract", row.contract)}
                            onMissing={() => setDrawerId(row.id)}
                          />
                        </td>
                        <td>
                          <LetterCell
                            letter={row.openingLetter}
                            pendingMissing
                            label="Opening letter"
                            onOpen={() => openLetter(row, "Opening letter", row.openingLetter)}
                            onMissing={() => setDrawerId(row.id)}
                          />
                        </td>
                        <td>
                          <LetterCell
                            letter={row.evaluation}
                            pendingMissing={false}
                            label="Evaluation"
                            onOpen={() => openLetter(row, "Evaluation", row.evaluation)}
                            onMissing={() => setDrawerId(row.id)}
                          />
                        </td>
                        <td>
                          {row.warnings.count > 0 ? (
                            <button
                              type="button"
                              className={`${styles.cell} ${styles.warnCount}`}
                              title={`${row.warnings.count} warning${row.warnings.count === 1 ? "" : "s"}`}
                              onClick={() => openLetter(row, "Warning", row.warnings)}
                            >
                              {row.warnings.count}
                            </button>
                          ) : (
                            <span className={`${styles.cell} ${styles.none}`}>·</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className={styles.pager}>
              <span>
                Showing {from}-{to} of {filtered.length} employees
              </span>
              <div className={styles.pagerBtns}>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </button>
                <span>
                  Page {safePage + 1} of {pageCount}
                </span>
                <button
                  type="button"
                  className={styles.btn}
                  disabled={safePage + 1 >= pageCount}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {drawer ? (
        <>
          <button
            type="button"
            className={styles.scrim}
            aria-label="Close"
            onClick={() => setDrawerId(null)}
          />
          <aside className={styles.drawer} aria-label="Employee documents">
            <div className={styles.drawerHead}>
              <div>
                <h2 className={styles.drawerTitle}>{drawer.name}</h2>
                <p className={styles.empMeta}>
                  ID {drawer.id}
                  {drawer.department ? ` · ${drawer.department}` : ""} · {drawer.approvedCount} of{" "}
                  {drawer.docs.length} approved
                </p>
              </div>
              <button type="button" className={styles.btn} onClick={() => setDrawerId(null)}>
                Close
              </button>
            </div>
            <div className={styles.actions} style={{ justifyContent: "flex-start" }}>
              <button
                type="button"
                className={styles.btn}
                disabled={drawer.status === "complete" || busy}
                onClick={() => void remind([drawer.id])}
              >
                Send reminder
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={!drawer.submittedCount || busy}
                onClick={() => void approveAll(drawer)}
              >
                Approve all submitted
              </button>
            </div>
            <h3 className={styles.section}>Submitted by employee</h3>
            {drawer.docs.map((doc) => (
              <div key={doc.type} className={styles.docRow}>
                <div>
                  <div className={styles.docLabel}>{doc.label}</div>
                  <div className={styles.docMeta}>{STATUS_LABEL[doc.status]}</div>
                  {doc.reviewNote ? <div className={styles.note}>{doc.reviewNote}</div> : null}
                </div>
                <div className={styles.actions}>
                  {doc.documentId ? (
                    <button
                      type="button"
                      className={styles.btn}
                      onClick={() => openDoc(drawer, doc)}
                    >
                      View
                    </button>
                  ) : null}
                  {doc.status === "submitted" ? (
                    <>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnOk}`}
                        onClick={() => {
                          setViewer({
                            title: doc.label,
                            subtitle: drawer.name,
                            documentId: doc.documentId || 0,
                            mimeType: doc.mimeType,
                            employeeId: drawer.id,
                            docType: doc.type,
                            canReview: true,
                          });
                          void reviewDoc(drawer.id, doc.type, "approve");
                        }}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnDanger}`}
                        onClick={() => openDoc(drawer, doc)}
                      >
                        Send back
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ))}
            <h3 className={styles.section}>Issued by HR</h3>
            <LetterRow label="Contract" letter={drawer.contract} onOpen={() => openLetter(drawer, "Contract", drawer.contract)} />
            <LetterRow
              label="Opening letter"
              letter={drawer.openingLetter}
              onOpen={() => openLetter(drawer, "Opening letter", drawer.openingLetter)}
            />
            <LetterRow
              label="Evaluation"
              letter={drawer.evaluation}
              optional
              onOpen={() => openLetter(drawer, "Evaluation", drawer.evaluation)}
            />
            <LetterRow
              label="Warnings"
              letter={drawer.warnings}
              optional
              onOpen={() => openLetter(drawer, "Warning", drawer.warnings)}
            />
          </aside>
        </>
      ) : null}

      {viewer ? (
        <div className={styles.modal} onClick={() => setViewer(null)}>
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.drawerHead}>
              <div>
                <h2 className={styles.drawerTitle}>{viewer.title}</h2>
                <p className={styles.empMeta}>{viewer.subtitle}</p>
              </div>
              <button type="button" className={styles.btn} onClick={() => setViewer(null)}>
                Close
              </button>
            </div>
            {viewer.mimeType?.startsWith("image/") ? (
              <img className={styles.preview} alt={viewer.title} src={previewUrl(viewer.documentId, loginId)} />
            ) : (
              <iframe
                className={styles.frame}
                title={viewer.title}
                src={previewUrl(viewer.documentId, loginId)}
              />
            )}
            {viewer.canReview && viewer.docType ? (
              <div className={styles.rejectBox}>
                <textarea
                  placeholder="Reason if sending back (employee will see this)"
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                />
                <div className={styles.actions} style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnOk}`}
                    disabled={busy}
                    onClick={() => void review("approve")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnDanger}`}
                    disabled={busy}
                    onClick={() => void review("reject")}
                  >
                    Send back
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </OptionalAdminShell>
  );

  async function reviewDoc(
    employeeId: number,
    docType: string,
    action: "approve" | "reject",
    note = "",
  ) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/employee-required-documents", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(viewerId),
        },
        body: JSON.stringify({
          employeeId,
          docType,
          action,
          note,
          actorLogin: loginId,
          viewerId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Review failed");
      showAppToast({
        message: action === "approve" ? "Document approved." : "Sent back to employee.",
        variant: "success",
      });
      setViewer(null);
      await load();
    } catch (err) {
      showAppToast({
        message: err instanceof Error ? err.message : "Review failed",
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  async function approveAll(row: EmpRow) {
    const pending = row.docs.filter((doc) => doc.status === "submitted");
    if (!pending.length) return;
    setBusy(true);
    try {
      for (const doc of pending) {
        const res = await fetch("/api/admin/employee-required-documents", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            ...viewerHeaders(viewerId),
          },
          body: JSON.stringify({
            employeeId: row.id,
            docType: doc.type,
            action: "approve",
            actorLogin: loginId,
            viewerId,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Review failed");
      }
      showAppToast({ message: "Submitted documents approved.", variant: "success" });
      await load();
    } catch (err) {
      showAppToast({
        message: err instanceof Error ? err.message : "Review failed",
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  }
}

function LetterCell({
  letter,
  pendingMissing,
  label,
  onOpen,
  onMissing,
}: {
  letter: Letter;
  pendingMissing: boolean;
  label: string;
  onOpen: () => void;
  onMissing: () => void;
}) {
  if (letter.issued) {
    return (
      <button
        type="button"
        className={`${styles.cell} ${styles.approved}`}
        title={`${label}: issued`}
        onClick={onOpen}
      >
        ✓
      </button>
    );
  }
  if (pendingMissing) {
    return (
      <button
        type="button"
        className={`${styles.cell} ${styles.missing}`}
        title={`${label}: pending`}
        onClick={onMissing}
      >
        ✗
      </button>
    );
  }
  return <span className={`${styles.cell} ${styles.none}`}>·</span>;
}

function LetterRow({
  label,
  letter,
  optional,
  onOpen,
}: {
  label: string;
  letter: Letter;
  optional?: boolean;
  onOpen: () => void;
}) {
  return (
    <div className={styles.docRow}>
      <div>
        <div className={styles.docLabel}>{label}</div>
        <div className={styles.docMeta}>
          {letter.issued
            ? letter.count > 1
              ? `${letter.count} on file`
              : "Issued"
            : optional
              ? "Not issued"
              : "Pending"}
        </div>
      </div>
      {letter.documentId ? (
        <button type="button" className={styles.btn} onClick={onOpen}>
          View
        </button>
      ) : null}
    </div>
  );
}
