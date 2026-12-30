"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FaBell } from "react-icons/fa";
import { parseTicketInstant } from "@/lib/ticket-time";
import { SERVER_TIMEZONE } from "@/lib/timezone";
import type { TungstenBreakAlertDetails } from "@/lib/tungsten-break-alert-shared";
import { BackToDashboard } from "../components/BackToDashboard";
import { useEmployeeSession } from "../employee-session-context";
import { TungstenAlertCard } from "./TungstenAlertCard";
import styles from "./inbox.module.css";

type InboxMessage = {
  id: number;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string | null;
  alert?: TungstenBreakAlertDetails;
};

type Filter = "all" | "alerts" | "other";

function storedEmployeeId() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("employeeId") || sessionStorage.getItem("employeeId") || "";
}

function formatWhen(value: string | null) {
  if (!value) return "";
  // Mongo/sqlNow stores naive UTC wall clock, e.g. "2026-12-23 15:25:52".
  const date = parseTicketInstant(value);
  if (!date) return value;
  return date.toLocaleString("en-US", {
    timeZone: SERVER_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function EmployeeInboxPage() {
  return (
    <Suspense fallback={null}>
      <EmployeeInbox />
    </Suspense>
  );
}

function EmployeeInbox() {
  const router = useRouter();
  const focusedAlert = Number(useSearchParams()?.get("alert")) || 0;
  const session = useEmployeeSession();
  const [employeeId, setEmployeeId] = useState("");
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async (id: string, silent = false) => {
    if (!id) {
      setError("Please log in again to view your inbox.");
      setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const res = await fetch("/api/employee-inbox", {
        cache: "no-store",
        headers: {
          "x-employee-id": id,
          "x-hrm-employee-id": id,
        },
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Could not load inbox");
      }
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setError("");
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : "Could not load inbox");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = session.employeeId || storedEmployeeId();
    setEmployeeId(id);
    void load(id);
    if (!id) return;
    const refresh = () => void load(id, true);
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("hrm-inbox-changed", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("hrm-inbox-changed", refresh);
    };
  }, [session.employeeId, load]);

  useEffect(() => {
    if (!focusedAlert || loading) return;
    setFilter("all");
    const timer = window.setTimeout(() => {
      document.getElementById(`alert-${focusedAlert}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [focusedAlert, loading]);

  async function patchInbox(body: Record<string, unknown>) {
    try {
      await fetch("/api/employee-inbox", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-employee-id": employeeId,
          "x-hrm-employee-id": employeeId,
        },
        body: JSON.stringify(body),
      });
      window.dispatchEvent(new Event("hrm-inbox-changed"));
    } catch {
      /* still open the linked page */
    }
  }

  async function markAllRead() {
    const now = new Date().toISOString();
    setMessages((current) => current.map((row) => ({ ...row, readAt: row.readAt || now })));
    await patchInbox({ action: "markAllRead" });
  }

  async function openMessage(message: InboxMessage) {
    const link = message.alert ? null : message.linkPath;
    if (!message.readAt && employeeId) {
      if (!link) {
        setMessages((current) =>
          current.map((row) =>
            row.id === message.id ? { ...row, readAt: new Date().toISOString() } : row,
          ),
        );
      }
      await patchInbox({ messageId: message.id });
    }
    if (link) router.push(link);
    else {
      setMessages((current) =>
        current.map((row) =>
          row.id === message.id
            ? { ...row, readAt: row.readAt || new Date().toISOString() }
            : row,
        ),
      );
    }
  }

  const alertCount = messages.filter((m) => m.alert).length;
  const otherCount = messages.length - alertCount;
  const hasUnread = messages.some((m) => !m.readAt);
  const shown = messages.filter((m) =>
    !alertCount || filter === "all" ? true : filter === "alerts" ? Boolean(m.alert) : !m.alert,
  );
  const filters: [Filter, string][] = [
    ["all", `All (${messages.length})`],
    ["alerts", `Attendance alerts (${alertCount})`],
    ["other", `Other (${otherCount})`],
  ];

  return (
    <div className={styles.page}>
      <BackToDashboard />
      <h1 className={styles.title}>Inbox</h1>
      <p className={styles.sub}>
        {alertCount
          ? "Attendance alerts and other messages."
          : "Reminders and messages from Human Resources."}
      </p>
      {alertCount ? (
        <div className={styles.toolbar}>
          {filters.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              className={`${styles.filterBtn} ${filter === key ? styles.filterActive : ""}`}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
          {hasUnread ? (
            <button
              type="button"
              className={`${styles.filterBtn} ${styles.markAll}`}
              onClick={() => void markAllRead()}
            >
              Mark all read
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      {loading ? <p className={styles.empty}>Loading inbox…</p> : null}
      {!loading && !error && messages.length === 0 ? (
        <p className={styles.empty}>Your inbox is empty.</p>
      ) : null}
      {messages.length > 0 && shown.length === 0 ? (
        <p className={styles.empty}>No messages here.</p>
      ) : null}
      <div className={styles.list}>
        {shown.map((message) => message.alert ? (
          <TungstenAlertCard
            key={message.id}
            alert={message.alert}
            title={message.title}
            when={formatWhen(message.createdAt)}
            unread={!message.readAt}
            focused={message.alert.id === focusedAlert}
            onRead={() => void openMessage(message)}
          />
        ) : (
          <button
            key={message.id}
            type="button"
            className={`${styles.card} ${message.readAt ? "" : styles.cardUnread}`}
            onClick={() => void openMessage(message)}
          >
            <span className={styles.avatar} aria-hidden>
              <FaBell />
            </span>
            <span className={styles.content}>
              <span className={styles.cardTop}>
                <span>
                  <span className={styles.from}>Human Resources</span>
                  <span className={styles.cardTitle}>{message.title}</span>
                </span>
                <span className={styles.time}>{formatWhen(message.createdAt)}</span>
              </span>
              <span className={styles.body}>{message.body}</span>
              <span className={styles.meta}>
                {!message.readAt ? <span className={styles.badge}>New</span> : null}
                {message.linkPath ? (
                  <span className={styles.action}>Upload documents</span>
                ) : null}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
