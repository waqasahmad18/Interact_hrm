/** Client-safe newest-first ticket sorting (no DB imports). */

function parseTicketTimeMs(c: string | Date | null | undefined): number {
  if (c instanceof Date) {
    const ms = c.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  const raw = String(c || "").trim();
  if (!raw) return 0;
  const ms = Date.parse(raw.includes("T") ? raw : raw.replace(" ", "T"));
  return Number.isFinite(ms) ? ms : 0;
}

export function ticketRecencyMs(t: {
  id?: number | string | null;
  updated_at?: string | Date | null;
  resolved_at?: string | Date | null;
  requested_at?: string | Date | null;
}): number {
  // Prefer applied/requested time so the newest leave request stays on top
  // (updated_at from backfill/approvals was burying real recent applications).
  const requested = parseTicketTimeMs(t.requested_at);
  if (requested) return requested;
  const updated = parseTicketTimeMs(t.updated_at);
  if (updated) return updated;
  const resolved = parseTicketTimeMs(t.resolved_at);
  if (resolved) return resolved;
  return Number(t.id) || 0;
}

/** Newest request first. Id as tiebreaker. */
export function sortTicketsNewestFirst<
  T extends {
    id?: number | string | null;
    updated_at?: string | Date | null;
    resolved_at?: string | Date | null;
    requested_at?: string | Date | null;
  },
>(tickets: T[]): T[] {
  return [...tickets].sort((a, b) => {
    const diff = ticketRecencyMs(b) - ticketRecencyMs(a);
    if (diff !== 0) return diff;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}
