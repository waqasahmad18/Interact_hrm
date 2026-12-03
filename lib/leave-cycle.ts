import { getDateStringInTimeZone, getParts, SERVER_TIMEZONE } from "./timezone";

function parseYmd(input: string | Date | null | undefined): { year: number; month: number; day: number } | null {
  if (!input) return null;

  if (typeof input === "string") {
    const s = input.trim();
    // Pure calendar date only — trust the digits (MySQL DATE as "YYYY-MM-DD").
    // Do NOT take the UTC prefix from ISO datetimes like "2025-08-24T19:00:00.000Z"
    // (that instant is 25 Aug in Asia/Karachi and would show one day early).
    const pure = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (pure) {
      return {
        year: Number(pure[1]),
        month: Number(pure[2]),
        day: Number(pure[3]),
      };
    }
    const parsed = new Date(s);
    if (Number.isNaN(parsed.getTime())) return null;
    const parts = getParts(parsed, SERVER_TIMEZONE);
    if (!parts) return null;
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
    };
  }

  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    // Use server timezone calendar parts to avoid Ubuntu/local date shifts.
    const parts = getParts(input, SERVER_TIMEZONE);
    if (!parts) return null;
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
    };
  }

  return null;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function normalizeAnniversaryDay(year: number, month: number, day: number): number {
  // Handle Feb 29 for non-leap years.
  if (month === 2 && day === 29 && !isLeapYear(year)) {
    return 28;
  }
  return day;
}

function buildYmd(year: number, month: number, day: number): string {
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

export function getLeaveCycleStartYmd(
  joinedDate: string | Date | null | undefined,
  now: Date = new Date()
): string | null {
  const joined = parseYmd(joinedDate);
  if (!joined) return null;

  const todayYmd = getDateStringInTimeZone(now, SERVER_TIMEZONE);
  const nowParts = getParts(now, SERVER_TIMEZONE);
  if (!nowParts) return null;
  const thisYear = nowParts.year;

  const thisYearDay = normalizeAnniversaryDay(thisYear, joined.month, joined.day);
  const annivThisYear = buildYmd(thisYear, joined.month, thisYearDay);

  const cycleYear = todayYmd >= annivThisYear ? thisYear : thisYear - 1;
  const cycleDay = normalizeAnniversaryDay(cycleYear, joined.month, joined.day);
  const cycleStart = buildYmd(cycleYear, joined.month, cycleDay);

  const joinedYmd = buildYmd(joined.year, joined.month, joined.day);
  return cycleStart < joinedYmd ? joinedYmd : cycleStart;
}

export function leaveDateToYmd(value: any): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const s = value.trim();
    // Pure YYYY-MM-DD only — never slice ISO UTC prefixes (off-by-one in PKT).
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return getDateStringInTimeZone(d, SERVER_TIMEZONE) || null;
}

/** Apply a saved adjustment unless we know it belongs to a previous leave cycle. */
export function shouldApplyLeaveAdjustment(
  updatedAt: any,
  cycleStart: string | null
): boolean {
  if (!cycleStart) return true;
  const updatedYmd = leaveDateToYmd(updatedAt);
  if (!updatedYmd) return true;
  return updatedYmd >= cycleStart;
}
