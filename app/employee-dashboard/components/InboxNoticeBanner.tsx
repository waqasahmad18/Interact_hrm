"use client";

import { useEffect, useState } from "react";
import styles from "./required-documents-banner.module.css";

type Props = {
  employeeId: string;
  onNavigate: (path: string) => void;
};

export function InboxNoticeBanner({ employeeId, onNavigate }: Props) {
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!employeeId || !/^\d+$/.test(employeeId)) {
      setUnreadCount(0);
      return;
    }
    let cancelled = false;
    fetch("/api/employee-inbox", {
      cache: "no-store",
      headers: {
        "x-employee-id": employeeId,
        "x-hrm-employee-id": employeeId,
      },
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success) return;
        setUnreadCount(Number(data.unreadCount) || 0);
      })
      .catch(() => {
        if (!cancelled) setUnreadCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId]);

  if (!unreadCount) return null;

  const label =
    unreadCount === 1
      ? "You have 1 new message in your inbox."
      : `You have ${unreadCount} new messages in your inbox.`;

  return (
    <button
      type="button"
      className={styles.banner}
      onClick={() => onNavigate("/employee-dashboard/inbox")}
    >
      <span>{label}</span>
      <strong>Open inbox</strong>
    </button>
  );
}
