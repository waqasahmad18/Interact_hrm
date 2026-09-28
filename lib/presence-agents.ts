import { pool } from "@/lib/db";
import { getPresenceSettings } from "@/lib/presence-settings";

const TABLE = "presence_agents";

export type AgentHealth = "healthy" | "stale" | "offline";

export type PresenceAgentRow = {
  id: number;
  machineId: string;
  hostname: string | null;
  windowsUser: string | null;
  hrmBaseUrl: string | null;
  localEmployeeId: string | null;
  assignedEmployeeId: string | null;
  agentVersion: string | null;
  agentProduct: string | null;
  lastIp: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  health: AgentHealth;
  assignedEmployeeName: string | null;
  assignedEmployeeCode: string | null;
  adminEnabled: boolean;
  assignmentLocked: boolean;
  idleSeconds: number | null;
};

type DbRow = {
  id: number;
  machine_id: string;
  hostname: string | null;
  windows_user: string | null;
  hrm_base_url: string | null;
  local_employee_id: string | null;
  assigned_employee_id: string | null;
  agent_version: string | null;
  agent_product?: string | null;
  last_ip: string | null;
  first_seen_at: Date | string | null;
  last_seen_at: Date | string | null;
  admin_enabled?: number | boolean | null;
  assignment_locked?: number | boolean | null;
  idle_seconds?: number | null;
  assigned_first_name?: string | null;
  assigned_last_name?: string | null;
  assigned_employee_code?: string | null;
  assigned_pseudonym?: string | null;
};

export async function ensurePresenceAgentsTable(): Promise<void> {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      id int(11) NOT NULL AUTO_INCREMENT,
      machine_id varchar(128) NOT NULL,
      hostname varchar(255) DEFAULT NULL,
      windows_user varchar(255) DEFAULT NULL,
      hrm_base_url varchar(512) DEFAULT NULL,
      local_employee_id varchar(64) DEFAULT NULL,
      assigned_employee_id varchar(64) DEFAULT NULL,
      agent_version varchar(32) DEFAULT NULL,
      agent_product varchar(64) DEFAULT NULL,
      last_ip varchar(45) DEFAULT NULL,
      first_seen_at datetime DEFAULT NULL,
      last_seen_at datetime DEFAULT NULL,
      pending_command varchar(32) DEFAULT NULL,
      command_issued_at datetime DEFAULT NULL,
      admin_enabled tinyint(1) NOT NULL DEFAULT 0,
      assignment_locked tinyint(1) NOT NULL DEFAULT 0,
      idle_seconds int DEFAULT NULL,
      created_at timestamp NOT NULL DEFAULT current_timestamp(),
      updated_at timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
      PRIMARY KEY (id),
      UNIQUE KEY uq_presence_agents_machine (machine_id),
      KEY idx_presence_agents_last_seen (last_seen_at),
      KEY idx_presence_agents_assigned (assigned_employee_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const alters = [
    `ALTER TABLE ${TABLE} ADD COLUMN pending_command varchar(32) DEFAULT NULL`,
    `ALTER TABLE ${TABLE} ADD COLUMN command_issued_at datetime DEFAULT NULL`,
    `ALTER TABLE ${TABLE} ADD COLUMN admin_enabled tinyint(1) NOT NULL DEFAULT 0`,
    `ALTER TABLE ${TABLE} ADD COLUMN assignment_locked tinyint(1) NOT NULL DEFAULT 0`,
    `ALTER TABLE ${TABLE} ADD COLUMN idle_seconds int DEFAULT NULL`,
    `ALTER TABLE ${TABLE} ADD COLUMN agent_product varchar(64) DEFAULT NULL`,
  ];
  for (const sql of alters) {
    try {
      await pool.execute(sql);
    } catch {
      /* already exists */
    }
  }
}

export function agentHealthFromLastSeen(lastSeen: Date | string | null): AgentHealth {
  if (!lastSeen) return "offline";
  const t = lastSeen instanceof Date ? lastSeen.getTime() : new Date(lastSeen).getTime();
  if (!Number.isFinite(t)) return "offline";
  const ageMs = Date.now() - t;
  if (ageMs <= 3 * 60 * 1000) return "healthy";
  if (ageMs <= 30 * 60 * 1000) return "stale";
  return "offline";
}

function toIso(v: Date | string | null): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : String(v);
}

function asBool(v: unknown, fallback = false): boolean {
  if (v === true || v === 1 || v === "1") return true;
  if (v === false || v === 0 || v === "0") return false;
  return fallback;
}

function mapRow(r: DbRow): PresenceAgentRow {
  const assignedEmployeeName =
    [r.assigned_first_name, r.assigned_last_name].filter(Boolean).join(" ").trim() || null;
  return {
    id: r.id,
    machineId: r.machine_id,
    hostname: r.hostname,
    windowsUser: r.windows_user,
    hrmBaseUrl: r.hrm_base_url,
    localEmployeeId: r.local_employee_id,
    assignedEmployeeId: r.assigned_employee_id,
    agentVersion: r.agent_version,
    agentProduct: r.agent_product ?? null,
    lastIp: r.last_ip,
    firstSeenAt: toIso(r.first_seen_at),
    lastSeenAt: toIso(r.last_seen_at),
    health: agentHealthFromLastSeen(r.last_seen_at),
    assignedEmployeeName,
    assignedEmployeeCode: r.assigned_employee_code ?? null,
    adminEnabled: asBool(r.admin_enabled, false),
    assignmentLocked: asBool(r.assignment_locked, false),
    idleSeconds:
      r.idle_seconds != null && Number.isFinite(Number(r.idle_seconds))
        ? Number(r.idle_seconds)
        : null,
  };
}

export type HeartbeatInput = {
  machineId: string;
  hostname?: string | null;
  windowsUser?: string | null;
  hrmBaseUrl?: string | null;
  localEmployeeId?: string | null;
  agentVersion?: string | null;
  agentProduct?: string | null;
  clientIp?: string | null;
};

export type AgentCommand =
  | "restart"
  | "exit"
  | "start"
  | "pause"
  | "resume"
  | "on";

export type HeartbeatResult = {
  assignedEmployeeId: string | null;
  assignedEmployeeName: string | null;
  pseudonym: string | null;
  command: AgentCommand | null;
  adminEnabled: boolean;
  idleSeconds: number;
  recheckWhileIdleSeconds: number;
  exitPassword: string;
  presenceEnabled: boolean;
  cameraVerificationEnabled: boolean;
};

export async function upsertAgentHeartbeat(
  input: HeartbeatInput
): Promise<HeartbeatResult> {
  await ensurePresenceAgentsTable();
  const machineId = String(input.machineId ?? "").trim();
  if (!machineId || machineId.length > 128) {
    throw new Error("machine_id required");
  }

  const hostname = trimOrNull(input.hostname, 255);
  const windowsUser = trimOrNull(input.windowsUser, 255);
  const hrmBaseUrl = trimOrNull(input.hrmBaseUrl, 512);
  const localEmployeeId = trimOrNull(input.localEmployeeId, 64);
  const agentVersion = trimOrNull(input.agentVersion, 32);
  const agentProduct = trimOrNull(input.agentProduct, 64);
  const lastIp = trimOrNull(input.clientIp, 45);
  const now = new Date();

  await pool.execute(
    `INSERT INTO ${TABLE}
      (machine_id, hostname, windows_user, hrm_base_url, local_employee_id, agent_version, agent_product, last_ip, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       hostname = VALUES(hostname),
       windows_user = VALUES(windows_user),
       hrm_base_url = COALESCE(VALUES(hrm_base_url), hrm_base_url),
       local_employee_id = VALUES(local_employee_id),
       agent_version = VALUES(agent_version),
       agent_product = COALESCE(VALUES(agent_product), agent_product),
       last_ip = VALUES(last_ip),
       last_seen_at = VALUES(last_seen_at)`,
    [
      machineId,
      hostname,
      windowsUser,
      hrmBaseUrl,
      localEmployeeId,
      agentVersion,
      agentProduct,
      lastIp,
      now,
      now,
    ]
  );

  const [rows] = await pool.execute(
    `SELECT pa.assigned_employee_id,
            pa.pending_command,
            pa.admin_enabled,
            pa.idle_seconds,
            e.first_name AS assigned_first_name,
            e.last_name AS assigned_last_name,
            e.pseudonym AS assigned_pseudonym
     FROM ${TABLE} pa
     LEFT JOIN hrm_employees e ON e.id = pa.assigned_employee_id
     WHERE pa.machine_id = ?
     LIMIT 1`,
    [machineId]
  );
  const list = rows as {
    assigned_employee_id: string | null;
    pending_command: string | null;
    admin_enabled: number | boolean | null;
    idle_seconds: number | null;
    assigned_first_name: string | null;
    assigned_last_name: string | null;
    assigned_pseudonym: string | null;
  }[];
  const row = list[0];
  const assignedEmployeeId = row?.assigned_employee_id?.trim() || null;
  const assignedEmployeeName =
    [row?.assigned_first_name, row?.assigned_last_name].filter(Boolean).join(" ").trim() ||
    null;
  const pseudonym = row?.assigned_pseudonym?.trim() || null;

  const settings = await getPresenceSettings();

  let command: AgentCommand | null = null;
  const rawCmd = (row?.pending_command ?? "").trim().toLowerCase();
  const allowed: AgentCommand[] = [
    "restart",
    "exit",
    "start",
    "pause",
    "resume",
    "on",
  ];
  if (allowed.includes(rawCmd as AgentCommand)) {
    command = rawCmd as AgentCommand;
    await pool.execute(
      `UPDATE ${TABLE} SET pending_command = NULL, command_issued_at = NULL WHERE machine_id = ?`,
      [machineId]
    );
    // Start/resume/on also flip admin_enabled so Stop→Start UI stays in sync
    if (command === "start" || command === "resume" || command === "on") {
      await pool.execute(
        `UPDATE ${TABLE} SET admin_enabled = 1 WHERE machine_id = ?`,
        [machineId]
      );
    } else if (command === "pause") {
      await pool.execute(
        `UPDATE ${TABLE} SET admin_enabled = 0 WHERE machine_id = ?`,
        [machineId]
      );
    }
  }

  // Re-read admin_enabled after possible command side-effect
  const [adminRows] = await pool.execute(
    `SELECT admin_enabled, idle_seconds FROM ${TABLE} WHERE machine_id = ? LIMIT 1`,
    [machineId]
  );
  const adminRow = (adminRows as { admin_enabled: number | boolean; idle_seconds: number | null }[])[0];
  const perAgentIdle =
    adminRow?.idle_seconds != null && Number(adminRow.idle_seconds) > 0
      ? Number(adminRow.idle_seconds)
      : null;

  return {
    assignedEmployeeId,
    assignedEmployeeName,
    pseudonym,
    command,
    adminEnabled: asBool(adminRow?.admin_enabled, false),
    idleSeconds: perAgentIdle ?? settings.idleWarningSeconds,
    recheckWhileIdleSeconds: settings.recheckWhileIdleSeconds,
    exitPassword: settings.agentExitPassword,
    presenceEnabled: settings.presenceEnabled,
    cameraVerificationEnabled: settings.cameraVerificationEnabled,
  };
}

export async function listPresenceAgents(): Promise<PresenceAgentRow[]> {
  await ensurePresenceAgentsTable();
  const [rows] = await pool.execute(
    `SELECT pa.*,
            e.first_name AS assigned_first_name,
            e.last_name AS assigned_last_name,
            e.employee_code AS assigned_employee_code
     FROM ${TABLE} pa
     LEFT JOIN hrm_employees e ON e.id = pa.assigned_employee_id
     ORDER BY pa.last_seen_at IS NULL, pa.last_seen_at DESC, pa.id DESC`
  );
  return (rows as DbRow[]).map(mapRow);
}

export async function setAgentAssignedEmployee(
  machineId: string,
  assignedEmployeeId: string | null,
  opts?: { hrmBaseUrl?: string | null }
): Promise<PresenceAgentRow | null> {
  await ensurePresenceAgentsTable();
  const mid = String(machineId ?? "").trim();
  if (!mid) throw new Error("machine_id required");

  let assigned: string | null = assignedEmployeeId?.trim() || null;
  if (assigned) {
    const [empRows] = await pool.execute(
      "SELECT id FROM hrm_employees WHERE id = ? LIMIT 1",
      [assigned]
    );
    const emp = empRows as { id: number }[];
    if (!emp[0]) throw new Error("Employee not found");
  }

  if (opts?.hrmBaseUrl !== undefined) {
    const url = trimOrNull(opts.hrmBaseUrl, 512);
    await pool.execute(
      `UPDATE ${TABLE}
       SET assigned_employee_id = ?, hrm_base_url = ?, assignment_locked = 1
       WHERE machine_id = ?`,
      [assigned, url, mid]
    );
  } else {
    await pool.execute(
      `UPDATE ${TABLE}
       SET assigned_employee_id = ?, assignment_locked = 1
       WHERE machine_id = ?`,
      [assigned, mid]
    );
  }

  return getAgentByMachineId(mid);
}

export async function unlockAgentAssignment(
  machineId: string
): Promise<PresenceAgentRow | null> {
  await ensurePresenceAgentsTable();
  const mid = String(machineId ?? "").trim();
  if (!mid) throw new Error("machine_id required");
  await pool.execute(
    `UPDATE ${TABLE} SET assignment_locked = 0 WHERE machine_id = ?`,
    [mid]
  );
  return getAgentByMachineId(mid);
}

export async function setAgentAdminEnabled(
  machineId: string,
  enabled: boolean
): Promise<PresenceAgentRow | null> {
  await ensurePresenceAgentsTable();
  const mid = String(machineId ?? "").trim();
  if (!mid) throw new Error("machine_id required");
  // Also queue pause/on so agent flips immediately on next heartbeat
  const cmd = enabled ? "on" : "pause";
  const now = new Date();
  await pool.execute(
    `UPDATE ${TABLE}
     SET admin_enabled = ?, pending_command = ?, command_issued_at = ?
     WHERE machine_id = ?`,
    [enabled ? 1 : 0, cmd, now, mid]
  );
  return getAgentByMachineId(mid);
}

export async function setAgentIdleSeconds(
  machineId: string,
  seconds: number
): Promise<PresenceAgentRow | null> {
  await ensurePresenceAgentsTable();
  const mid = String(machineId ?? "").trim();
  if (!mid) throw new Error("machine_id required");
  const n = Math.max(5, Math.min(86400, Math.floor(seconds)));
  await pool.execute(`UPDATE ${TABLE} SET idle_seconds = ? WHERE machine_id = ?`, [
    n,
    mid,
  ]);
  return getAgentByMachineId(mid);
}

async function getAgentByMachineId(mid: string): Promise<PresenceAgentRow | null> {
  const [rows] = await pool.execute(
    `SELECT pa.*,
            e.first_name AS assigned_first_name,
            e.last_name AS assigned_last_name,
            e.employee_code AS assigned_employee_code
     FROM ${TABLE} pa
     LEFT JOIN hrm_employees e ON e.id = pa.assigned_employee_id
     WHERE pa.machine_id = ?
     LIMIT 1`,
    [mid]
  );
  const list = rows as DbRow[];
  return list[0] ? mapRow(list[0]) : null;
}

function trimOrNull(v: string | null | undefined, max: number): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

export async function queueAgentCommand(input: {
  machineId?: string | null;
  all?: boolean;
  command: AgentCommand;
}): Promise<number> {
  await ensurePresenceAgentsTable();
  const cmd = input.command;
  const allowed: AgentCommand[] = [
    "restart",
    "exit",
    "start",
    "pause",
    "resume",
    "on",
  ];
  if (!allowed.includes(cmd)) {
    throw new Error("invalid command");
  }
  const now = new Date();

  // Start/Stop for Guard = admin_enabled, not process kill (watchdog restarts exit)
  const adminFlip =
    cmd === "start" || cmd === "resume" || cmd === "on"
      ? 1
      : cmd === "pause"
        ? 0
        : null;

  if (input.all) {
    if (adminFlip !== null) {
      const [res] = await pool.execute(
        `UPDATE ${TABLE}
         SET pending_command = ?, command_issued_at = ?, admin_enabled = ?`,
        [cmd === "start" ? "on" : cmd, now, adminFlip]
      );
      return (res as { affectedRows?: number }).affectedRows ?? 0;
    }
    const [res] = await pool.execute(
      `UPDATE ${TABLE} SET pending_command = ?, command_issued_at = ?`,
      [cmd, now]
    );
    return (res as { affectedRows?: number }).affectedRows ?? 0;
  }

  const mid = String(input.machineId ?? "").trim();
  if (!mid) throw new Error("machine_id required unless all=true");

  if (adminFlip !== null) {
    const [res] = await pool.execute(
      `UPDATE ${TABLE}
       SET pending_command = ?, command_issued_at = ?, admin_enabled = ?
       WHERE machine_id = ?`,
      [cmd === "start" ? "on" : cmd, now, adminFlip, mid]
    );
    const n = (res as { affectedRows?: number }).affectedRows ?? 0;
    if (n === 0) throw new Error("Agent not found");
    return n;
  }

  const [res] = await pool.execute(
    `UPDATE ${TABLE} SET pending_command = ?, command_issued_at = ? WHERE machine_id = ?`,
    [cmd, now, mid]
  );
  const n = (res as { affectedRows?: number }).affectedRows ?? 0;
  if (n === 0) throw new Error("Agent not found");
  return n;
}

export async function deletePresenceAgent(machineId: string): Promise<boolean> {
  await ensurePresenceAgentsTable();
  const mid = String(machineId ?? "").trim();
  if (!mid) return false;
  const [res] = await pool.execute(`DELETE FROM ${TABLE} WHERE machine_id = ?`, [
    mid,
  ]);
  return ((res as { affectedRows?: number }).affectedRows ?? 0) > 0;
}

export async function deleteAllPresenceAgents(): Promise<number> {
  await ensurePresenceAgentsTable();
  const [res] = await pool.execute(`DELETE FROM ${TABLE}`);
  return (res as { affectedRows?: number }).affectedRows ?? 0;
}
