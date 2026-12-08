import { pool, query } from "@/lib/db";
import {
  getEmployeeAccessPayload,
} from "@/lib/access-control/store";
import { permissionSetHas } from "@/lib/access-control/permission-scope";

export const INVENTORY_VIEW_PERM = "ops.inventory.view";
export const INVENTORY_MANAGE_PERM = "ops.inventory.manage";

export const ASSET_STATUSES = [
  "in_stock",
  "assigned",
  "repair",
  "retired",
  "lost",
] as const;

export type AssetStatus = (typeof ASSET_STATUSES)[number];

export type InventoryItem = {
  id: number;
  sku: string;
  name: string;
  category: string;
  brand: string | null;
  model: string | null;
  description: string | null;
  specs?: string | Record<string, unknown> | null;
  unit: string;
  track_serial: number;
  reorder_level: number;
  is_active: number;
  assets_total?: number;
  assets_in_stock?: number;
  assets_assigned?: number;
};

export type InventoryAsset = {
  id: number;
  item_id: number;
  asset_tag: string;
  serial_number: string | null;
  status: AssetStatus | string;
  location: string | null;
  notes: string | null;
  purchase_date: string | null;
  purchase_cost: number | null;
  assigned_employee_id: number | null;
  assigned_at: string | null;
  item_name?: string;
  item_sku?: string;
  item_category?: string;
  assignee_name?: string | null;
  assignee_department?: string | null;
};

function isStatus(v: string): v is AssetStatus {
  return (ASSET_STATUSES as readonly string[]).includes(v);
}

export async function viewerInventoryAccess(
  viewerId: string,
  opts?: { isAdminPortal?: boolean },
): Promise<{
  ok: boolean;
  canView: boolean;
  canManage: boolean;
  error?: string;
}> {
  // Admin portal login has no numeric employeeId — full inventory access.
  if (opts?.isAdminPortal) {
    return { ok: true, canView: true, canManage: true };
  }
  if (!viewerId || !/^\d+$/.test(viewerId)) {
    return { ok: false, canView: false, canManage: false, error: "viewerId required" };
  }
  try {
    const access = await getEmployeeAccessPayload(viewerId);
    const perms = new Set(access.permissions || []);
    const canManage = permissionSetHas(perms, INVENTORY_MANAGE_PERM);
    const canView =
      canManage || permissionSetHas(perms, INVENTORY_VIEW_PERM);
    return { ok: canView, canView, canManage };
  } catch {
    return { ok: false, canView: false, canManage: false, error: "Access check failed" };
  }
}

/** One-shot demo catalog + stock unit for empty installs. */
export async function seedDemoLaptop(actorEmployeeId?: number | null): Promise<{
  itemId: number;
  assetId: number;
  created: boolean;
}> {
  const existing = await listInventoryItems({
    q: "LAP-DEMO-001",
    activeOnly: false,
  });
  const hit = existing.find(
    (i) => String(i.sku).toUpperCase() === "LAP-DEMO-001",
  );
  if (hit) {
    const assets = await listInventoryAssets({ item_id: hit.id });
    return {
      itemId: hit.id,
      assetId: assets[0]?.id || 0,
      created: false,
    };
  }
  const itemId = await createInventoryItem({
    sku: "LAP-DEMO-001",
    name: "Demo Laptop",
    category: "Laptop",
    brand: "Dell",
    model: "Latitude 5540",
    description: "Sample IT laptop for inventory walkthrough",
    specs: {
      cpu: "Intel i7-1365U",
      ram_gb: 16,
      storage: "512GB NVMe SSD",
      screen_size: '15.6"',
      os: "Windows 11 Pro",
    },
    reorder_level: 2,
    track_serial: true,
    created_by_employee_id: actorEmployeeId ?? null,
  });
  const assetId = await createInventoryAsset({
    item_id: itemId,
    asset_tag: "IT-LAP-DEMO-001",
    serial_number: "SN-DEMO-LAT5540-001",
    location: "IT Store",
    notes: "Demo unit — safe to assign/return for testing",
    created_by_employee_id: actorEmployeeId ?? null,
  });
  return { itemId, assetId, created: true };
}

export async function listInventoryItems(opts?: {
  q?: string;
  category?: string;
  activeOnly?: boolean;
}): Promise<InventoryItem[]> {
  const params: unknown[] = [];
  let sql = `
    SELECT i.*,
      (SELECT COUNT(*) FROM inventory_assets a WHERE a.item_id = i.id) AS assets_total,
      (SELECT COUNT(*) FROM inventory_assets a WHERE a.item_id = i.id AND a.status = 'in_stock') AS assets_in_stock,
      (SELECT COUNT(*) FROM inventory_assets a WHERE a.item_id = i.id AND a.status = 'assigned') AS assets_assigned
    FROM inventory_items i
    WHERE 1=1`;
  if (opts?.activeOnly !== false) {
    sql += ` AND i.is_active = 1`;
  }
  if (opts?.category) {
    sql += ` AND i.category = ?`;
    params.push(opts.category);
  }
  if (opts?.q) {
    sql += ` AND (i.name LIKE ? OR i.sku LIKE ? OR i.brand LIKE ? OR i.model LIKE ?)`;
    const like = `%${opts.q}%`;
    params.push(like, like, like, like);
  }
  sql += ` ORDER BY i.name ASC, i.id ASC`;
  const [rows] = (await query(sql, params)) as any;
  return Array.isArray(rows) ? rows : [];
}

export async function createInventoryItem(input: {
  sku: string;
  name: string;
  category?: string;
  brand?: string | null;
  model?: string | null;
  description?: string | null;
  specs?: Record<string, string | number> | null;
  unit?: string;
  track_serial?: boolean;
  reorder_level?: number;
  created_by_employee_id?: number | null;
}): Promise<number> {
  const sku = String(input.sku || "").trim();
  const name = String(input.name || "").trim();
  const brand = String(input.brand || "").trim();
  const model = String(input.model || "").trim();
  if (!sku || !name) throw new Error("sku and name are required");
  if (!brand) throw new Error("brand is required");
  if (!model) throw new Error("model is required");
  const specsJson =
    input.specs && Object.keys(input.specs).length
      ? JSON.stringify(input.specs)
      : null;
  const [result] = (await pool.execute(
    `INSERT INTO inventory_items
      (sku, name, category, brand, model, description, specs, unit, track_serial, reorder_level, created_by_employee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      sku,
      name,
      String(input.category || "Other").trim() || "Other",
      brand,
      model,
      input.description ? String(input.description).trim() : null,
      specsJson,
      String(input.unit || "pcs").trim() || "pcs",
      input.track_serial === false ? 0 : 1,
      Number(input.reorder_level) || 0,
      input.created_by_employee_id ?? null,
    ],
  )) as any;
  return Number(result?.insertId) || 0;
}

export async function listInventoryAssets(opts?: {
  q?: string;
  status?: string;
  item_id?: number;
  employee_id?: number;
}): Promise<InventoryAsset[]> {
  const params: unknown[] = [];
  let sql = `
    SELECT a.*,
      i.name AS item_name,
      i.sku AS item_sku,
      i.category AS item_category,
      TRIM(CONCAT(COALESCE(e.first_name,''), ' ', COALESCE(e.last_name,''))) AS assignee_name,
      d.name AS assignee_department
    FROM inventory_assets a
    INNER JOIN inventory_items i ON i.id = a.item_id
    LEFT JOIN hrm_employees e ON e.id = a.assigned_employee_id
    LEFT JOIN employee_jobs j ON j.employee_id = e.id
    LEFT JOIN departments d ON d.id = j.department_id
    WHERE 1=1`;
  if (opts?.item_id) {
    sql += ` AND a.item_id = ?`;
    params.push(opts.item_id);
  }
  if (opts?.status) {
    sql += ` AND a.status = ?`;
    params.push(opts.status);
  }
  if (opts?.employee_id) {
    sql += ` AND a.assigned_employee_id = ?`;
    params.push(opts.employee_id);
  }
  if (opts?.q) {
    sql += ` AND (
      a.asset_tag LIKE ? OR a.serial_number LIKE ? OR a.location LIKE ?
      OR i.name LIKE ? OR i.sku LIKE ?
      OR CONCAT(COALESCE(e.first_name,''), ' ', COALESCE(e.last_name,'')) LIKE ?
    )`;
    const like = `%${opts.q}%`;
    params.push(like, like, like, like, like, like);
  }
  sql += ` ORDER BY a.updated_at DESC, a.id DESC`;
  const [rows] = (await query(sql, params)) as any;
  return Array.isArray(rows) ? rows : [];
}

export async function createInventoryAsset(input: {
  item_id: number;
  asset_tag: string;
  serial_number?: string | null;
  location?: string | null;
  notes?: string | null;
  purchase_date?: string | null;
  purchase_cost?: number | null;
  created_by_employee_id?: number | null;
}): Promise<number> {
  const itemId = Number(input.item_id);
  const tag = String(input.asset_tag || "").trim();
  if (!itemId || !tag) throw new Error("item_id and asset_tag are required");

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = (await conn.execute(
      `INSERT INTO inventory_assets
        (item_id, asset_tag, serial_number, status, location, notes, purchase_date, purchase_cost, created_by_employee_id)
       VALUES (?, ?, ?, 'in_stock', ?, ?, ?, ?, ?)`,
      [
        itemId,
        tag,
        input.serial_number ? String(input.serial_number).trim() : null,
        input.location ? String(input.location).trim() : null,
        input.notes ? String(input.notes).trim() : null,
        input.purchase_date || null,
        input.purchase_cost != null ? Number(input.purchase_cost) : null,
        input.created_by_employee_id ?? null,
      ],
    )) as any;
    const assetId = Number(result?.insertId) || 0;
    await conn.execute(
      `INSERT INTO inventory_movements
        (item_id, asset_id, movement_type, from_status, to_status, actor_employee_id, qty, notes)
       VALUES (?, ?, 'receive', NULL, 'in_stock', ?, 1, ?)`,
      [
        itemId,
        assetId,
        input.created_by_employee_id ?? null,
        input.notes ? String(input.notes).trim() : "Asset received into stock",
      ],
    );
    await conn.commit();
    return assetId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function assignInventoryAsset(input: {
  asset_id: number;
  employee_id: number;
  actor_employee_id?: number | null;
  notes?: string | null;
  location?: string | null;
}): Promise<void> {
  const assetId = Number(input.asset_id);
  const employeeId = Number(input.employee_id);
  if (!assetId || !employeeId) throw new Error("asset_id and employee_id required");

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = (await conn.execute(
      `SELECT id, item_id, status, assigned_employee_id FROM inventory_assets WHERE id = ? LIMIT 1 FOR UPDATE`,
      [assetId],
    )) as any;
    const asset = Array.isArray(rows) ? rows[0] : null;
    if (!asset) throw new Error("Asset not found");
    const fromStatus = String(asset.status || "in_stock");
    if (fromStatus === "retired" || fromStatus === "lost") {
      throw new Error(`Cannot assign asset with status ${fromStatus}`);
    }
    await conn.execute(
      `UPDATE inventory_assets
       SET status = 'assigned',
           assigned_employee_id = ?,
           assigned_at = NOW(),
           location = COALESCE(?, location),
           notes = COALESCE(?, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        employeeId,
        input.location ? String(input.location).trim() : null,
        input.notes ? String(input.notes).trim() : null,
        assetId,
      ],
    );
    await conn.execute(
      `INSERT INTO inventory_movements
        (item_id, asset_id, movement_type, from_status, to_status, employee_id, actor_employee_id, qty, notes)
       VALUES (?, ?, 'assign', ?, 'assigned', ?, ?, 1, ?)`,
      [
        Number(asset.item_id),
        assetId,
        fromStatus,
        employeeId,
        input.actor_employee_id ?? null,
        input.notes ? String(input.notes).trim() : null,
      ],
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function returnInventoryAsset(input: {
  asset_id: number;
  actor_employee_id?: number | null;
  notes?: string | null;
  location?: string | null;
  to_status?: AssetStatus;
}): Promise<void> {
  const assetId = Number(input.asset_id);
  const toStatus = input.to_status && isStatus(input.to_status) ? input.to_status : "in_stock";
  if (!assetId) throw new Error("asset_id required");

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = (await conn.execute(
      `SELECT id, item_id, status, assigned_employee_id FROM inventory_assets WHERE id = ? LIMIT 1 FOR UPDATE`,
      [assetId],
    )) as any;
    const asset = Array.isArray(rows) ? rows[0] : null;
    if (!asset) throw new Error("Asset not found");
    const fromStatus = String(asset.status || "assigned");
    const prevEmployee = asset.assigned_employee_id
      ? Number(asset.assigned_employee_id)
      : null;
    await conn.execute(
      `UPDATE inventory_assets
       SET status = ?,
           assigned_employee_id = NULL,
           assigned_at = NULL,
           location = COALESCE(?, location),
           notes = COALESCE(?, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        toStatus,
        input.location ? String(input.location).trim() : null,
        input.notes ? String(input.notes).trim() : null,
        assetId,
      ],
    );
    await conn.execute(
      `INSERT INTO inventory_movements
        (item_id, asset_id, movement_type, from_status, to_status, employee_id, actor_employee_id, qty, notes)
       VALUES (?, ?, 'return', ?, ?, ?, ?, 1, ?)`,
      [
        Number(asset.item_id),
        assetId,
        fromStatus,
        toStatus,
        prevEmployee,
        input.actor_employee_id ?? null,
        input.notes ? String(input.notes).trim() : null,
      ],
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function listRecentMovements(limit = 40) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 40));
  const [rows] = (await query(
    `SELECT m.*,
       i.name AS item_name,
       i.sku AS item_sku,
       a.asset_tag,
       TRIM(CONCAT(COALESCE(e.first_name,''), ' ', COALESCE(e.last_name,''))) AS employee_name
     FROM inventory_movements m
     LEFT JOIN inventory_items i ON i.id = m.item_id
     LEFT JOIN inventory_assets a ON a.id = m.asset_id
     LEFT JOIN hrm_employees e ON e.id = m.employee_id
     ORDER BY m.id DESC
     LIMIT ${safeLimit}`,
  )) as any;
  return Array.isArray(rows) ? rows : [];
}

export type LowStockItem = InventoryItem & {
  assets_in_stock: number;
  assets_total: number;
  deficit: number;
};

/** Items whose in-stock count is at/below reorder_level (reorder_level > 0). */
export function computeLowStock(items: InventoryItem[]): LowStockItem[] {
  return items
    .filter((i) => Number(i.is_active) !== 0)
    .map((i) => {
      const inStock = Number(i.assets_in_stock) || 0;
      const total = Number(i.assets_total) || 0;
      const reorder = Number(i.reorder_level) || 0;
      return {
        ...i,
        assets_in_stock: inStock,
        assets_total: total,
        deficit: Math.max(0, reorder - inStock),
      };
    })
    .filter((i) => i.reorder_level > 0 && i.assets_in_stock <= i.reorder_level)
    .sort((a, b) => b.deficit - a.deficit || a.name.localeCompare(b.name));
}

export function buildInventoryReport(opts: {
  items: InventoryItem[];
  assets: InventoryAsset[];
}) {
  const byCategory: Record<
    string,
    { items: number; assets: number; in_stock: number; assigned: number }
  > = {};
  for (const item of opts.items) {
    const cat = String(item.category || "Other").trim() || "Other";
    if (!byCategory[cat]) {
      byCategory[cat] = { items: 0, assets: 0, in_stock: 0, assigned: 0 };
    }
    byCategory[cat].items += 1;
  }
  const byStatus: Record<string, number> = {};
  const byDepartment: Record<string, number> = {};
  for (const asset of opts.assets) {
    const st = String(asset.status || "unknown");
    byStatus[st] = (byStatus[st] || 0) + 1;
    const cat = String(asset.item_category || "Other").trim() || "Other";
    if (!byCategory[cat]) {
      byCategory[cat] = { items: 0, assets: 0, in_stock: 0, assigned: 0 };
    }
    byCategory[cat].assets += 1;
    if (st === "in_stock") byCategory[cat].in_stock += 1;
    if (st === "assigned") byCategory[cat].assigned += 1;
    if (st === "assigned") {
      const dept =
        String(asset.assignee_department || "").trim() || "Unassigned dept";
      byDepartment[dept] = (byDepartment[dept] || 0) + 1;
    }
  }
  return {
    byCategory: Object.entries(byCategory)
      .map(([category, counts]) => ({ category, ...counts }))
      .sort((a, b) => b.assets - a.assets || a.category.localeCompare(b.category)),
    byStatus: Object.entries(byStatus)
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count),
    byDepartment: Object.entries(byDepartment)
      .map(([department, count]) => ({ department, count }))
      .sort((a, b) => b.count - a.count || a.department.localeCompare(b.department)),
    lowStock: computeLowStock(opts.items),
  };
}

export async function markAssetStatus(input: {
  asset_id: number;
  to_status: AssetStatus;
  actor_employee_id?: number | null;
  notes?: string | null;
  location?: string | null;
}): Promise<void> {
  const assetId = Number(input.asset_id);
  if (!assetId || !isStatus(input.to_status)) {
    throw new Error("asset_id and valid to_status required");
  }
  if (input.to_status === "assigned") {
    throw new Error("Use assign action to assign an asset");
  }
  if (input.to_status === "in_stock") {
    await returnInventoryAsset({
      asset_id: assetId,
      actor_employee_id: input.actor_employee_id,
      notes: input.notes,
      location: input.location,
      to_status: "in_stock",
    });
    return;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = (await conn.execute(
      `SELECT id, item_id, status, assigned_employee_id FROM inventory_assets WHERE id = ? LIMIT 1 FOR UPDATE`,
      [assetId],
    )) as any;
    const asset = Array.isArray(rows) ? rows[0] : null;
    if (!asset) throw new Error("Asset not found");
    const fromStatus = String(asset.status || "in_stock");
    const clearAssignee =
      input.to_status === "retired" ||
      input.to_status === "lost" ||
      input.to_status === "repair";
    await conn.execute(
      `UPDATE inventory_assets
       SET status = ?,
           assigned_employee_id = IF(?, NULL, assigned_employee_id),
           assigned_at = IF(?, NULL, assigned_at),
           location = COALESCE(?, location),
           notes = COALESCE(?, notes),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        input.to_status,
        clearAssignee ? 1 : 0,
        clearAssignee ? 1 : 0,
        input.location ? String(input.location).trim() : null,
        input.notes ? String(input.notes).trim() : null,
        assetId,
      ],
    );
    await conn.execute(
      `INSERT INTO inventory_movements
        (item_id, asset_id, movement_type, from_status, to_status, employee_id, actor_employee_id, qty, notes)
       VALUES (?, ?, 'adjust', ?, ?, ?, ?, 1, ?)`,
      [
        Number(asset.item_id),
        assetId,
        fromStatus,
        input.to_status,
        asset.assigned_employee_id ? Number(asset.assigned_employee_id) : null,
        input.actor_employee_id ?? null,
        input.notes ? String(input.notes).trim() : null,
      ],
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
