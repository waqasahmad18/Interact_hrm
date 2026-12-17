"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Legacy path — Advance register lives on Admin Dashboard. */
export default function EmployeeAdvanceRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/admin/advance");
  }, [router]);
  return null;
}
