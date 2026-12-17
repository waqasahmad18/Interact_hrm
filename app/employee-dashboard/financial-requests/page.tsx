"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Legacy path — Request inbox lives on Admin Dashboard. */
export default function EmployeeFinancialRequestsRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin/financial-requests");
  }, [router]);
  return null;
}
