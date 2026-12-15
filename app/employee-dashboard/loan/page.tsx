"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Legacy path — redirects into Loan & Advance hub (Register). */
export default function EmployeeLoanRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/employee-dashboard/loan-advance?tab=register");
  }, [router]);
  return null;
}
