"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Legacy path — redirects into Loan & Advance hub (Requests). */
export default function EmployeeFinancialRequestsRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/employee-dashboard/loan-advance?tab=requests");
  }, [router]);
  return null;
}
