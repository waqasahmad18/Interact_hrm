import { redirect } from "next/navigation";

/** Generate Ticket discarded — Leave Ledger replaces it. */
export default function GenerateTicketRedirectPage() {
  redirect("/employee-dashboard/leave-ledger");
}
