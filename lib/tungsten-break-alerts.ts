import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { getDbDriver, pool } from "@/lib/db";
import { getMongoDb } from "@/lib/mongo";
import { calendarDay, flexibleDayRangeFilter, mixedIdValues, toMs } from "@/lib/mongo-helpers";
import { ATTENDANCE_TABLE } from "@/lib/attendance-table";
import { isAutoClockOutRecord } from "@/lib/attendance-auto-clock-out";
import {
  normalizeDateKey,
  normalizeShiftTimeString,
  parseAttendanceDateTimeMs,
  type ShiftAssignmentTiming,
} from "@/lib/shift-timing";
import { getDateStringInTimeZone, SERVER_TIMEZONE } from "@/lib/timezone";
import { parseZkbioDateTimeMs } from "@/lib/zkbio-time";
import { PUNCH_ONLY_EMPLOYEES, PUNCH_ONLY_EMPLOYEE_IDS } from "@/lib/punch-only-employees";
import { chipOwnedByHead, detectDeptHeadHint } from "@/lib/dept-heads";
import { isCeoOrgRole } from "@/lib/org-role";
import { isHrDepartment } from "@/lib/access-control/hr-access";
import { sameOrgDeptFamily } from "@/lib/access-control/data-scope";
import { listDirectReportIds } from "@/lib/employee-hierarchy-table";
import { ensureEmployeeInboxTable, insertInboxMessage } from "@/lib/employee-inbox";
import {
  evaluateSessionTrips,
  isAdminStaffDepartment,
  isRealPunchEvent,
  matchPinsToEmployees,
  normalizePin,
  punchDirection,
  type MatchPin,
  type RuleBreak,
  type RulePunch,
} from "@/lib/tungsten-break-alert-rules";
import {
  buildAlertMessage,
  TUNGSTEN_BREAK_ALERT_KIND,
  type TungstenAlertPunch,
  type TungstenBreakAlertDetails,
} from "@/lib/tungsten-break-alert-shared";

const LOOKBACK_MS = 48 * 60 * 60 * 1000;
const TABLE = "tungsten_break_alerts";
const STATE_TABLE = "tungsten_break_alert_state";

const BREAK_TABLES: [string, string][] = [
  ["breaks", "break"],
  ["prayer_breaks", "prayer_break"],
  ["refreshment_breaks", "refreshment_break"],
  ["meeting_breaks", "meeting_break"],
];

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Details = Omit<TungstenBreakAlertDetails, "id">;

type Employee = {
  id: string;
  code: string;
  name: string;
  first: string;
  last: string;
  pseudonym: string | null;
  role: string;
  department: string;
};

type Recipient = {
  id: string;
  kind: "hr" | "ceo";
  headHint: string | null;
  department: string;
  directReports: Set<string>;
};

const str = (v: unknown) => String(v ?? "").trim();
const isMongo = () => getDbDriver() === "mongo";
const sqlStamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const iso = (ms: number) => new Date(ms).toISOString();

async function rows(sql: string, params: unknown[] = []): Promise<Row[]> {
  const [r] = await pool.query<RowDataPacket[]>(sql, params);
  return (r as Row[]) || [];
}

let ready: Promise<void> | null = null;
function ensureTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      if (isMongo()) {
        const db = await getMongoDb();
        await db.collection(TABLE).createIndex({ alert_key: 1 }, { unique: true });
        await db.collection(TABLE).createIndex({ id: 1 });
        return;
      }
      await pool.query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
        id int(10) unsigned NOT NULL AUTO_INCREMENT,
        alert_key varchar(100) NOT NULL,
        employee_id varchar(64) NOT NULL,
        department_name varchar(191) DEFAULT NULL,
        punch_at varchar(32) NOT NULL,
        details text NOT NULL,
        created_at varchar(32) NOT NULL,
        updated_at varchar(32) NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_tba_alert_key (alert_key),
        KEY idx_tba_punch_at (punch_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await pool.query(`CREATE TABLE IF NOT EXISTS ${STATE_TABLE} (
        state_key varchar(40) NOT NULL,
        state_value varchar(64) NOT NULL,
        PRIMARY KEY (state_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    })().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

/** Only punches after the feature first ran are checked. */
async function activationMs(nowMs: number): Promise<number> {
  const read = async () =>
    (await rows(`SELECT state_value FROM ${STATE_TABLE} WHERE state_key = ? LIMIT 1`, ["activated_at"]))[0];
  let row = await read();
  if (!row) {
    await pool.query(
      `INSERT INTO ${STATE_TABLE} (state_key, state_value) VALUES (?, ?)`,
      ["activated_at", iso(nowMs)],
    );
    row = await read();
  }
  const ms = Date.parse(str(row?.state_value));
  return Number.isFinite(ms) ? ms : nowMs;
}

/* ---------- people ---------- */

async function loadEmployees(): Promise<Map<string, Employee>> {
  const list = await rows(
    `SELECT e.id, e.employee_code, e.first_name, e.last_name, e.pseudonym, e.role,
            COALESCE(d.name, j.job_category) AS department_name
     FROM hrm_employees e
     LEFT JOIN employee_jobs j ON e.id = j.employee_id
     LEFT JOIN departments d ON j.department_id = d.id
     WHERE e.status IS NULL OR e.status IN ('enabled', 'active', 'Enabled', 'Active')
     ORDER BY e.first_name ASC, e.last_name ASC, e.id ASC`,
  );
  const map = new Map<string, Employee>();
  for (const r of list) {
    const id = str(r.id);
    if (!id) continue;
    const department = str(r.department_name);
    const existing = map.get(id);
    if (existing) {
      if (!existing.department && department) existing.department = department;
      continue;
    }
    const first = str(r.first_name);
    const last = str(r.last_name);
    const pseudonym = str(r.pseudonym);
    map.set(id, {
      id,
      code: str(r.employee_code),
      first,
      last,
      name: `${first} ${last}`.replace(/\s+/g, " ").trim() || `Employee ${id}`,
      pseudonym: pseudonym && !/^(na|n\/a|-)$/i.test(pseudonym) ? pseudonym : null,
      role: str(r.role),
      department,
    });
  }
  return map;
}

async function loadRecipients(employees: Map<string, Employee>): Promise<Recipient[]> {
  const out: Recipient[] = [];
  for (const e of employees.values()) {
    if (isCeoOrgRole(e.role)) {
      let direct: string[] = [];
      try {
        direct = await listDirectReportIds(e.id);
      } catch {
        /* hierarchy optional */
      }
      out.push({
        id: e.id,
        kind: "ceo",
        headHint: detectDeptHeadHint(e.first, e.last),
        department: e.department,
        directReports: new Set(direct),
      });
    } else if (isHrDepartment(e.department)) {
      out.push({ id: e.id, kind: "hr", headHint: null, department: e.department, directReports: new Set() });
    }
  }
  return out;
}

function canSee(r: Recipient, employeeId: string, department: string): boolean {
  if (r.id === employeeId) return false;
  if (r.kind === "hr") return true;
  if (r.directReports.has(employeeId)) return true;
  if (r.headHint) return chipOwnedByHead(department, r.headHint);
  return Boolean(r.department && department && sameOrgDeptFamily(r.department, department));
}

/* ---------- source data ---------- */

function timeMs(v: unknown): number | null {
  return isMongo() ? toMs(v) : parseAttendanceDateTimeMs(v);
}

async function loadRange(
  table: string,
  startCol: string,
  endCol: string,
  extra: string[],
  fromMs: number,
  toMsValue: number,
): Promise<Row[]> {
  if (isMongo()) {
    const db = await getMongoDb();
    const from = getDateStringInTimeZone(fromMs, SERVER_TIMEZONE);
    const to = getDateStringInTimeZone(toMsValue, SERVER_TIMEZONE);
    return db
      .collection(table)
      .find(flexibleDayRangeFilter(from, to, ["date", startCol]))
      .toArray();
  }
  const cols = ["id", "employee_id", startCol, endCol, ...extra].join(", ");
  return rows(`SELECT ${cols} FROM ${table} WHERE ${startCol} >= ?`, [sqlStamp(fromMs)]);
}

async function loadBreaks(fromMs: number, nowMs: number): Promise<Map<string, RuleBreak[]>> {
  const map = new Map<string, RuleBreak[]>();
  for (const [table, prefix] of BREAK_TABLES) {
    let list: Row[] = [];
    try {
      list = await loadRange(table, `${prefix}_start`, `${prefix}_end`, [], fromMs, nowMs);
    } catch (err) {
      // A missing table is fine; any other failure must stop the run to avoid false alerts.
      if ((err as { code?: string })?.code !== "ER_NO_SUCH_TABLE") throw err;
    }
    for (const r of list) {
      const startMs = timeMs(r[`${prefix}_start`]);
      if (startMs == null) continue;
      const id = str(r.employee_id);
      const arr = map.get(id) || [];
      arr.push({ startMs, endMs: timeMs(r[`${prefix}_end`]) });
      map.set(id, arr);
    }
  }
  return map;
}

async function loadPunches(fromMs: number, nowMs: number): Promise<Row[]> {
  if (isMongo()) {
    const db = await getMongoDb();
    return db
      .collection("zkbio_punch_log")
      .find({
        $or: [
          { event_time: { $gte: new Date(fromMs - 6 * 3600000), $lte: new Date(nowMs + 6 * 3600000) } },
          { event_time: { $gte: sqlStamp(fromMs - 6 * 3600000) } },
        ],
      })
      .toArray();
  }
  return rows(
    `SELECT id, log_id, DATE_FORMAT(event_time, '%Y-%m-%d %H:%i:%s') AS event_time, pin,
            first_name, last_name, event_name, reader_name, dept_name, raw_json
     FROM zkbio_punch_log WHERE event_time >= ?`,
    [sqlStamp(fromMs)],
  );
}

function punchMs(r: Row): number | null {
  if (r.raw_json) return parseZkbioDateTimeMs(r);
  // MySQL keeps the Karachi wall clock; Mongo keeps UTC.
  return isMongo() ? toMs(r.event_time) : parseZkbioDateTimeMs(r.event_time);
}

async function loadShifts(ids: string[]): Promise<Map<string, Row[]>> {
  const map = new Map<string, Row[]>();
  if (!ids.length) return map;
  let list: Row[];
  if (isMongo()) {
    const db = await getMongoDb();
    list = await db.collection("shift_assignments").find({ employee_id: { $in: mixedIdValues(ids) } }).toArray();
  } else {
    list = await rows(
      `SELECT id, employee_id, shift_name, start_time, end_time, assigned_date
       FROM shift_assignments WHERE employee_id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
  }
  for (const r of list) {
    const id = str(r.employee_id);
    map.set(id, [...(map.get(id) || []), r]);
  }
  return map;
}

function shiftLabelTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

function pickShift(list: Row[] | undefined, clockInMs: number) {
  const day = getDateStringInTimeZone(clockInMs, SERVER_TIMEZONE);
  const usable = (list || [])
    .map((r) => ({
      id: Number(r.id) || 0,
      name: str(r.shift_name),
      shift: {
        start_time: normalizeShiftTimeString(r.start_time) || "",
        end_time: normalizeShiftTimeString(r.end_time) || "",
        assigned_date: (isMongo() ? calendarDay(r.assigned_date) : normalizeDateKey(r.assigned_date)) || "",
      } as ShiftAssignmentTiming,
    }))
    .filter((s) => s.shift.start_time && s.shift.end_time && s.shift.assigned_date && s.shift.assigned_date <= day)
    .sort((a, b) => b.shift.assigned_date.localeCompare(a.shift.assigned_date) || b.id - a.id);
  const s = usable[0];
  if (!s) return null;
  const span = `${shiftLabelTime(s.shift.start_time)} – ${shiftLabelTime(s.shift.end_time)}`;
  return { shift: s.shift, label: s.name ? `${s.name} (${span})` : span };
}

/* ---------- storage ---------- */

function parseDetails(r: Row): TungstenBreakAlertDetails | null {
  try {
    const d = (typeof r.details === "string" ? JSON.parse(r.details) : r.details) as Details;
    if (!d?.firstPunch) return null;
    return { ...d, id: Number(r.id) };
  } catch {
    return null;
  }
}

function toAlertPunch(p: RulePunch): TungstenAlertPunch {
  return { at: iso(p.atMs), reader: p.reader, direction: p.direction };
}

async function deliver(alertId: number, d: Details, recipients: Recipient[]) {
  const targets = recipients.filter((r) => canSee(r, d.employeeId, d.department));
  if (!targets.length) return 0;
  const existing = await rows(
    `SELECT employee_id FROM hrm_employee_inbox WHERE kind = ? AND source_id = ?`,
    [TUNGSTEN_BREAK_ALERT_KIND, alertId],
  );
  const have = new Set(existing.map((r) => str(r.employee_id)));
  const { title, body } = buildAlertMessage(d);
  let sent = 0;
  for (const r of targets) {
    if (have.has(r.id)) continue;
    await insertInboxMessage({
      employeeId: Number(r.id),
      kind: TUNGSTEN_BREAK_ALERT_KIND,
      title,
      body,
      linkPath: `/employee-dashboard/inbox?alert=${alertId}`,
      sourceId: alertId,
    });
    sent++;
  }
  return sent;
}

export type TungstenAlertRunResult = { created: number; updated: number; withdrawn: number; delivered: number };

async function runOnce(nowMs: number): Promise<TungstenAlertRunResult> {
  const result = { created: 0, updated: 0, withdrawn: 0, delivered: 0 };
  await ensureTables();
  await ensureEmployeeInboxTable();
  const activeFrom = await activationMs(nowMs);
  const checkFrom = Math.max(activeFrom, nowMs - LOOKBACK_MS);
  if (nowMs <= checkFrom) return result;
  const loadFrom = checkFrom - 24 * 3600000;

  const attendance = (await loadRange(ATTENDANCE_TABLE, "clock_in", "clock_out", ["auto_clock_out", "last_presence_ack_at"], loadFrom, nowMs))
    .map((r) => ({
      employeeId: str(r.employee_id),
      clockInMs: timeMs(r.clock_in),
      clockOutMs: timeMs(r.clock_out),
      autoClockOut: isAutoClockOutRecord(r.auto_clock_out),
      lastAckMs: timeMs(r.last_presence_ack_at),
    }))
    .filter((s): s is typeof s & { clockInMs: number } => s.clockInMs != null && s.clockInMs >= loadFrom && s.clockInMs <= nowMs)
    .sort((a, b) => a.clockInMs - b.clockInMs);
  if (!attendance.some((s) => s.autoClockOut || s.clockOutMs == null || s.clockOutMs >= checkFrom)) return result;

  const employees = await loadEmployees();
  const adminPins = new Set(PUNCH_ONLY_EMPLOYEES.map((e) => normalizePin(e.pin)));

  const pinInfo = new Map<string, MatchPin>();
  const pinPunches = new Map<string, RulePunch[]>();
  for (const r of await loadPunches(loadFrom, nowMs)) {
    const pin = normalizePin(r.pin);
    if (!pin || adminPins.has(pin) || !isRealPunchEvent(r.event_name)) continue;
    const atMs = punchMs(r);
    if (atMs == null || atMs < loadFrom) continue;
    const info = pinInfo.get(pin) || { pin, name: "", department: "" };
    const name = `${str(r.first_name)} ${str(r.last_name)}`.trim();
    if (name) info.name = name;
    if (str(r.dept_name)) info.department = str(r.dept_name);
    pinInfo.set(pin, info);
    const reader = str(r.reader_name);
    const arr = pinPunches.get(pin) || [];
    arr.push({ atMs, reader, direction: punchDirection(reader) });
    pinPunches.set(pin, arr);
  }
  if (!pinInfo.size) return result;

  const mapping = matchPinsToEmployees(
    [...pinInfo.values()],
    [...employees.values()].map((e) => ({ ...e, isCeo: isCeoOrgRole(e.role) })),
  );
  const byEmployee = new Map<string, { punches: RulePunch[]; zkDept: string }>();
  for (const [pin, id] of mapping) {
    const zkDept = pinInfo.get(pin)?.department || "";
    const emp = employees.get(id);
    if (!emp || PUNCH_ONLY_EMPLOYEE_IDS.has(id) || isAdminStaffDepartment(emp.department) || isAdminStaffDepartment(zkDept)) continue;
    const cur = byEmployee.get(id) || { punches: [], zkDept };
    cur.punches.push(...(pinPunches.get(pin) || []));
    byEmployee.set(id, cur);
  }

  const sessions = attendance.filter((s) => byEmployee.has(s.employeeId));
  if (!sessions.length) return result;

  const [breaks, shifts, recipients, stored] = await Promise.all([
    loadBreaks(loadFrom, nowMs),
    loadShifts([...new Set(sessions.map((s) => s.employeeId))]),
    loadRecipients(employees),
    rows(`SELECT * FROM ${TABLE} WHERE punch_at >= ?`, [iso(loadFrom)]),
  ]);
  const storedByKey = new Map(stored.map((r) => [str(r.alert_key), r]));

  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i];
    const emp = employees.get(s.employeeId)!;
    const src = byEmployee.get(s.employeeId)!;
    const next = sessions.slice(i + 1).find((n) => n.employeeId === s.employeeId && n.clockInMs > s.clockInMs);
    const shift = pickShift(shifts.get(s.employeeId), s.clockInMs);
    const trips = evaluateSessionTrips(
      { ...s, nextClockInMs: next?.clockInMs ?? null, shift: shift?.shift ?? null },
      src.punches,
      breaks.get(s.employeeId) || [],
      nowMs,
    );
    const zkDept = /^department name$/i.test(src.zkDept) ? "" : src.zkDept;
    const department = emp.department || zkDept || "Unassigned";

    for (const trip of trips) {
      if (trip.first.atMs < checkFrom) continue;
      const key = `${emp.id}:${trip.first.atMs}`;
      const existing = storedByKey.get(key);

      if (trip.status === "covered") {
        // A break recorded after the alert was raised clears it.
        if (existing) {
          const id = Number(existing.id);
          await pool.query(`DELETE FROM hrm_employee_inbox WHERE kind = ? AND source_id = ?`, [TUNGSTEN_BREAK_ALERT_KIND, id]);
          await pool.query(`DELETE FROM ${TABLE} WHERE id = ?`, [id]);
          storedByKey.delete(key);
          result.withdrawn++;
        }
        continue;
      }
      if (trip.status !== "alert") continue;

      const details: Details = {
        employeeId: emp.id,
        employeeName: emp.name,
        pseudonym: emp.pseudonym,
        department,
        shiftLabel: shift?.label ?? null,
        clockIn: iso(s.clockInMs),
        firstPunch: toAlertPunch(trip.first),
        returnPunch: trip.back ? toAlertPunch(trip.back) : null,
      };

      if (existing) {
        const id = Number(existing.id);
        const prev = parseDetails(existing);
        if (prev && details.returnPunch && prev.returnPunch?.at !== details.returnPunch.at) {
          const merged: Details = { ...prev, returnPunch: details.returnPunch };
          const json = JSON.stringify({ ...merged, id: undefined });
          await pool.query(`UPDATE ${TABLE} SET details = ?, updated_at = ? WHERE id = ?`, [json, iso(nowMs), id]);
          const { title, body } = buildAlertMessage(merged);
          await pool.query(
            `UPDATE hrm_employee_inbox SET title = ?, body = ? WHERE kind = ? AND source_id = ?`,
            [title.slice(0, 180), body.slice(0, 1000), TUNGSTEN_BREAK_ALERT_KIND, id],
          );
          existing.details = json;
          result.updated++;
        }
        const latest = parseDetails(existing);
        if (latest) result.delivered += await deliver(id, latest, recipients);
        continue;
      }

      const json = JSON.stringify(details);
      try {
        const [ins] = await pool.query<ResultSetHeader>(
          `INSERT INTO ${TABLE} (alert_key, employee_id, department_name, punch_at, details, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [key, emp.id, department, details.firstPunch.at, json, iso(nowMs), iso(nowMs)],
        );
        const id = Number(ins.insertId);
        storedByKey.set(key, { id, alert_key: key, details: json });
        result.created++;
        result.delivered += await deliver(id, details, recipients);
      } catch (err) {
        const code = (err as { code?: unknown })?.code;
        if (code !== "ER_DUP_ENTRY" && code !== 11000) throw err;
      }
    }
  }
  return result;
}

type GlobalRun = typeof globalThis & { __tungstenAlertRun?: Promise<TungstenAlertRunResult> | null };

export function tungstenAlertsEnabled(): boolean {
  const v = str(process.env.TUNGSTEN_BREAK_ALERTS_ENABLED).toLowerCase();
  return v !== "false" && v !== "0";
}

export function runTungstenBreakAlerts(nowMs: number = Date.now()): Promise<TungstenAlertRunResult> {
  const g = globalThis as GlobalRun;
  if (!g.__tungstenAlertRun) {
    g.__tungstenAlertRun = runOnce(nowMs).finally(() => {
      g.__tungstenAlertRun = null;
    });
  }
  return g.__tungstenAlertRun;
}

export async function runTungstenBreakAlertsSafely(): Promise<void> {
  if (!tungstenAlertsEnabled()) return;
  try {
    const r = await runTungstenBreakAlerts();
    if (r.created || r.updated || r.withdrawn || r.delivered) {
      console.log(`[tungsten-alerts] created=${r.created} updated=${r.updated} withdrawn=${r.withdrawn} delivered=${r.delivered}`);
    }
  } catch (err) {
    console.error("[tungsten-alerts] run failed:", err);
  }
}

/* ---------- reading ---------- */

let scopeCache: { at: number; employees: Map<string, Employee>; recipients: Recipient[] } | null = null;

async function loadScope() {
  if (scopeCache && Date.now() - scopeCache.at < 60_000) return scopeCache;
  const employees = await loadEmployees();
  const recipients = await loadRecipients(employees);
  scopeCache = { at: Date.now(), employees, recipients };
  return scopeCache;
}

/** Alerts among `ids` that this viewer may currently see. */
export async function loadVisibleTungstenAlerts(
  viewerId: number | string,
  ids: number[],
): Promise<Map<number, TungstenBreakAlertDetails>> {
  const out = new Map<number, TungstenBreakAlertDetails>();
  const wanted = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
  if (!wanted.length) return out;
  const { employees, recipients } = await loadScope();
  const viewer = recipients.find((r) => r.id === str(viewerId));
  if (!viewer) return out;
  await ensureTables();
  const list = await rows(`SELECT * FROM ${TABLE} WHERE id IN (${wanted.map(() => "?").join(",")})`, wanted);
  for (const r of list) {
    const d = parseDetails(r);
    if (!d) continue;
    const department = employees.get(d.employeeId)?.department || d.department;
    if (canSee(viewer, d.employeeId, department)) out.set(d.id, d);
  }
  return out;
}
