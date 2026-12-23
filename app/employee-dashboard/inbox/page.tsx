"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BackToDashboard } from "../components/BackToDashboard";
import { useEmployeeSession } from "../employee-session-context";
import styles from "./inbox.module.css";

type InboxMessage = {
  id: number;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: string | null;
  createdAt: string | null;
};

function storedEmployeeId() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("employeeId") || sessionStorage.getItem("employeeId") || "";
}

function formatWhen(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function EmployeeInboxPage() {
  const router = useRouter();
  const session = useEmployeeSession();
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (employeeId: string) => {
    if (!employeeId) {
      setError("Please log in again to view your inbox.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const headers = {
        "x-employee-id": employeeId,
        "x-hrm-employee-id": employeeId,
      };
      const res = await fetch("/api/employee-inbox", { cache: "no-store", headers });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Could not load inbox");
      }
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      if (Number(data.unreadCount) > 0) {
        await fetch("/api/employee-inbox", {
          method: "PATCH",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        setMessages((current) =>
          current.map((message) => ({
            ...message,
            readAt: message.readAt || new Date().toISOString(),
          })),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inbox");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = session.employeeId || storedEmployeeId();
    void load(id);
  }, [session.employeeId, load]);

  return (
    <div className={styles.page}>
      <BackToDashboard />
      <h1 className={styles.title}>Inbox</h1>
      <p className={styles.sub}>Messages from Human Resources and the HRM system.</p>
      {error ? <p className={styles.error}>{error}</p> : null}
      {loading ? <p className={styles.empty}>Loading inbox…</p> : null}
      {!loading && !error && messages.length === 0 ? (
        <p className={styles.empty}>Your inbox is empty.</p>
      ) : null}
      <div className={styles.list}>
        {messages.map((message) => (
          <button
            key={message.id}
            type="button"
            className={`${styles.card} ${message.readAt ? "" : styles.cardUnread}`}
            onClick={() => {
              if (message.linkPath) router.push(message.linkPath);
            }}
          >
            <div className={styles.cardTop}>
              <h2 className={styles.cardTitle}>{message.title}</h2>
              <span className={styles.time}>{formatWhen(message.createdAt)}</span>
            </div>
            <p className={styles.body}>{message.body}</p>
            {!message.readAt ? <span className={styles.badge}>New</span> : null}
            {message.linkPath ? <span className={styles.badge}>Open My Documents</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
