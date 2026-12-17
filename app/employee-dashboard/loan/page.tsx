"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Legacy path — Loan register lives on Admin Dashboard. */
export default function EmployeeLoanRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin/loan");
  }, [router]);
  return null;
}
