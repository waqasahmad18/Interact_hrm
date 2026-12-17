"use client";

import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import React from "react";
import adminStyles from "../admin-page.module.css";
import LoanAdvanceRequestsTable, {
  type LoanAdvanceRequestRow,
} from "@/app/components/LoanAdvanceRequestsTable";
import { toastError } from "@/lib/app-toast";

export default function AdminFinancialRequestsPage() {
  const [requests, setRequests] = React.useState<LoanAdvanceRequestRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [processingId, setProcessingId] = React.useState<number | null>(null);
  const [viewerId, setViewerId] = React.useState("");
  const [decidedByName, setDecidedByName] = React.useState("Admin");

  const fetchRequests = React.useCallback(async () => {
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
        setRequests(data.requests || []);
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
    void fetchRequests();
  }, [fetchRequests]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${window.location.host}/api/ws`);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data.toString());
        if (msg?.type === "financial_request_update") void fetchRequests();
      } catch {
        /* ignore */
      }
    };
    return () => ws.close();
  }, [fetchRequests]);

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
      void fetchRequests();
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
          <h1 className={adminStyles.title}>Loan &amp; Advance — Requests</h1>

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
        </div>
      </div>
    </OptionalAdminShell>
  );
}
