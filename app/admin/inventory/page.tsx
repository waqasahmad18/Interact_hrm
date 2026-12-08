"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import { isAdminBrowserSession } from "@/lib/access-control/employee-shell";
import { toastError, toastSuccess } from "@/lib/app-toast";
import {
  PRODUCT_CATEGORIES,
  formatSpecsSummary,
  getProductCategory,
} from "@/lib/inventory-product-fields";
import styles from "./inventory.module.css";

type TabId = "assets" | "items" | "movements" | "reports";

type ItemRow = {
  id: number;
  sku: string;
  name: string;
  category: string;
  brand?: string | null;
  model?: string | null;
  specs?: string | Record<string, unknown> | null;
  reorder_level?: number;
  assets_total?: number;
  assets_in_stock?: number;
  assets_assigned?: number;
};

type AssetRow = {
  id: number;
  item_id: number;
  asset_tag: string;
  serial_number?: string | null;
  status: string;
  location?: string | null;
  item_name?: string;
  item_sku?: string;
  item_category?: string;
  assigned_employee_id?: number | null;
  assignee_name?: string | null;
  assignee_department?: string | null;
};

type MovementRow = {
  id: number;
  movement_type: string;
  from_status?: string | null;
  to_status?: string | null;
  item_name?: string;
  item_sku?: string;
  asset_tag?: string | null;
  employee_name?: string | null;
  notes?: string | null;
  created_at?: string;
};

type LowStockRow = ItemRow & {
  assets_in_stock: number;
  assets_total: number;
  deficit: number;
};

type Report = {
  byCategory: {
    category: string;
    items: number;
    assets: number;
    in_stock: number;
    assigned: number;
  }[];
  byStatus: { status: string; count: number }[];
  byDepartment: { department: string; count: number }[];
  lowStock: LowStockRow[];
};

type EmpOpt = {
  id: string;
  name: string;
  pseudonym?: string;
  department?: string;
};

type Summary = {
  items: number;
  assets: number;
  in_stock: number;
  assigned: number;
  repair: number;
  low_stock: number;
};

function viewerHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const headers: Record<string, string> = {};
  const id = localStorage.getItem("employeeId") || "";
  const loginId = localStorage.getItem("loginId") || "";
  if (/^\d+$/.test(id)) {
    headers["x-employee-id"] = id;
    headers["x-hrm-employee-id"] = id;
  }
  if (loginId) headers["x-hrm-login-id"] = loginId;
  if (isAdminBrowserSession()) headers["x-hrm-portal"] = "admin";
  return headers;
}

function viewerId(): string {
  if (typeof window === "undefined") return "";
  const id = localStorage.getItem("employeeId") || "";
  return /^\d+$/.test(id) ? id : "";
}

function statusBadge(status: string) {
  const s = String(status || "").toLowerCase();
  if (s === "in_stock") return `${styles.badge} ${styles.badgeStock}`;
  if (s === "assigned") return `${styles.badge} ${styles.badgeAssigned}`;
  if (s === "repair") return `${styles.badge} ${styles.badgeRepair}`;
  return `${styles.badge} ${styles.badgeMuted}`;
}

function titleStatus(status: string) {
  return String(status || "")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
}

function empLabel(e: EmpOpt) {
  const base = e.name || `Employee ${e.id}`;
  return e.pseudonym ? `${base} (${e.pseudonym})` : base;
}

export default function InventoryPage() {
  const [tab, setTab] = useState<TabId>("assets");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [summary, setSummary] = useState<Summary>({
    items: 0,
    assets: 0,
    in_stock: 0,
    assigned: 0,
    repair: 0,
    low_stock: 0,
  });
  const [items, setItems] = useState<ItemRow[]>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [lowStock, setLowStock] = useState<LowStockRow[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [employees, setEmployees] = useState<EmpOpt[]>([]);

  const [productCategory, setProductCategory] = useState("Laptop");
  const [productFields, setProductFields] = useState<Record<string, string>>({});
  const [reorderLevel, setReorderLevel] = useState("2");
  const activeCategory = useMemo(
    () => getProductCategory(productCategory),
    [productCategory],
  );
  const [assetForm, setAssetForm] = useState({
    item_id: "",
    asset_tag: "",
    serial_number: "",
    location: "IT Store",
  });
  const [assignAsset, setAssignAsset] = useState<AssetRow | null>(null);
  const [empQuery, setEmpQuery] = useState("");
  const [selectedEmp, setSelectedEmp] = useState<EmpOpt | null>(null);
  const [assignNotes, setAssignNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const seededRef = React.useRef(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({
        view: "overview",
      });
      const vid = viewerId();
      if (vid) params.set("viewerId", vid);
      if (q.trim()) params.set("q", q.trim());
      if (status) params.set("status", status);
      const res = await fetch(`/api/inventory?${params}`, {
        cache: "no-store",
        headers: viewerHeaders(),
      });
      const data = await res.json();
      if (!data.success) {
        setError(data.error || "Could not load inventory");
        setItems([]);
        setAssets([]);
        setMovements([]);
        setLowStock([]);
        setReport(null);
        return data;
      }
      setCanManage(Boolean(data.canManage));
      setSummary({
        items: data.summary?.items || 0,
        assets: data.summary?.assets || 0,
        in_stock: data.summary?.in_stock || 0,
        assigned: data.summary?.assigned || 0,
        repair: data.summary?.repair || 0,
        low_stock: data.summary?.low_stock || 0,
      });
      setItems(Array.isArray(data.items) ? data.items : []);
      setAssets(Array.isArray(data.assets) ? data.assets : []);
      setMovements(Array.isArray(data.movements) ? data.movements : []);
      setLowStock(Array.isArray(data.lowStock) ? data.lowStock : []);
      setReport(data.report || null);
      if (Array.isArray(data.items) && data.items[0]) {
        setAssetForm((f) =>
          f.item_id ? f : { ...f, item_id: String(data.items[0].id) },
        );
      }
      return data;
    } catch {
      setError("Network error loading inventory");
      return null;
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  useEffect(() => {
    void (async () => {
      const data = await load();
      if (
        !seededRef.current &&
        data?.success &&
        data?.canManage &&
        Array.isArray(data.items) &&
        data.items.length === 0
      ) {
        seededRef.current = true;
        try {
          const res = await fetch("/api/inventory", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...viewerHeaders(),
            },
            body: JSON.stringify({
              action: "seed_demo",
              viewerId: viewerId() || undefined,
            }),
          });
          const seeded = await res.json();
          if (seeded?.success) {
            toastSuccess(
              seeded.created
                ? "Demo Laptop added to catalog + stock"
                : "Demo Laptop already present",
            );
            await load();
          }
        } catch {
          /* soft */
        }
      }
    })();
  }, [load]);

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    (async () => {
      try {
        const vid = viewerId();
        const qs = vid ? `?viewerId=${encodeURIComponent(vid)}` : "";
        const res = await fetch(`/api/employee-list${qs}`, {
          cache: "no-store",
          headers: viewerHeaders(),
        });
        const data = await res.json();
        const rows = Array.isArray(data?.employees)
          ? data.employees
          : Array.isArray(data)
            ? data
            : [];
        if (cancelled) return;
        setEmployees(
          rows
            .map((e: any) => {
              const id = String(e.id || e.employee_id || "").trim();
              if (!id) return null;
              const name = `${e.first_name || ""} ${e.last_name || ""}`.trim();
              return {
                id,
                name: name || `Employee ${id}`,
                pseudonym: String(e.pseudonym || "").trim() || undefined,
                department: String(e.department_name || e.department || "").trim() || undefined,
              } as EmpOpt;
            })
            .filter(Boolean) as EmpOpt[],
        );
      } catch {
        /* soft */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canManage]);

  const itemOptions = useMemo(
    () =>
      items.map((i) => ({
        value: String(i.id),
        label: `${i.name} (${i.sku})`,
      })),
    [items],
  );

  const filteredEmployees = useMemo(() => {
    const needle = empQuery.trim().toLowerCase();
    if (!needle) return employees.slice(0, 12);
    return employees
      .filter((e) => {
        const hay = `${e.name} ${e.pseudonym || ""} ${e.id} ${e.department || ""}`.toLowerCase();
        return hay.includes(needle);
      })
      .slice(0, 12);
  }, [employees, empQuery]);

  async function postAction(payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...viewerHeaders(),
        },
        body: JSON.stringify({ ...payload, viewerId: viewerId() }),
      });
      const data = await res.json();
      if (!data.success) {
        toastError(data.error || "Action failed");
        return false;
      }
      toastSuccess("Saved");
      await load();
      return true;
    } catch {
      toastError("Network error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openAssign(asset: AssetRow) {
    setAssignAsset(asset);
    setSelectedEmp(null);
    setEmpQuery("");
    setAssignNotes("");
  }

  async function confirmAssign() {
    if (!assignAsset || !selectedEmp) {
      toastError("Pick an employee first");
      return;
    }
    const ok = await postAction({
      action: "assign",
      asset_id: assignAsset.id,
      employee_id: Number(selectedEmp.id),
      notes: assignNotes || null,
    });
    if (ok) setAssignAsset(null);
  }

  return (
    <OptionalAdminShell>
      <div className={styles.page}>
        <div className={styles.inner}>
          <h1 className={styles.title}>Inventory</h1>
          <p className={styles.subtitle}>
            Products (Catalog) → Receive assets into stock → Assign to employees.
            IT roles need Inventory permissions in System Control; admin portal
            already has full access.
          </p>

          {error ? <p className={styles.error}>{error}</p> : null}

          {lowStock.length > 0 ? (
            <div className={styles.alert}>
              <b>Low stock:</b>{" "}
              {lowStock
                .slice(0, 4)
                .map(
                  (i) =>
                    `${i.name} (${i.assets_in_stock}/${i.reorder_level || 0})`,
                )
                .join(" · ")}
              {lowStock.length > 4 ? ` · +${lowStock.length - 4} more` : ""}
              <button
                type="button"
                className={styles.alertLink}
                onClick={() => setTab("reports")}
              >
                View reports
              </button>
            </div>
          ) : null}

          <div className={styles.summaryRow}>
            <div className={styles.summaryCard}>
              <div className={styles.summaryLabel}>Items</div>
              <div className={styles.summaryValue}>{summary.items}</div>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.summaryLabel}>Assets</div>
              <div className={styles.summaryValue}>{summary.assets}</div>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.summaryLabel}>In stock</div>
              <div className={styles.summaryValue}>{summary.in_stock}</div>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.summaryLabel}>Assigned</div>
              <div className={styles.summaryValue}>{summary.assigned}</div>
            </div>
            <div className={styles.summaryCard}>
              <div className={styles.summaryLabel}>Low stock</div>
              <div
                className={`${styles.summaryValue}${
                  summary.low_stock ? ` ${styles.summaryWarn}` : ""
                }`}
              >
                {summary.low_stock}
              </div>
            </div>
          </div>

          <div className={styles.toolbar}>
            <input
              className={styles.input}
              placeholder="Search name, SKU, tag, serial, employee…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              className={styles.select}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="in_stock">In stock</option>
              <option value="assigned">Assigned</option>
              <option value="repair">Repair</option>
              <option value="retired">Retired</option>
              <option value="lost">Lost</option>
            </select>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              onClick={() => void load()}
            >
              Refresh
            </button>
          </div>

          <div className={styles.tabs} role="tablist">
            {(
              [
                ["assets", "Assets"],
                ["items", "Products"],
                ["movements", "History"],
                ["reports", "Reports"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className={`${styles.tab}${tab === id ? ` ${styles.tabOn}` : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? <div className={styles.empty}>Loading inventory…</div> : null}

          {!loading && canManage && tab === "items" ? (
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Add product easily</h2>
              <p className={styles.muted} style={{ marginTop: -6, marginBottom: 12 }}>
                Category choose karo (Laptop / RAM / Hard Disk…). Required fields
                (*) fill karo → Add product. Phir Assets tab se physical unit
                receive karo.
              </p>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label className={styles.label}>
                    Category <span className={styles.req}>*</span>
                  </label>
                  <select
                    className={styles.select}
                    value={productCategory}
                    onChange={(e) => {
                      setProductCategory(e.target.value);
                      setProductFields({});
                    }}
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <p className={styles.muted}>{activeCategory.hint}</p>
                </div>
                {activeCategory.fields.map((field) => (
                  <div key={field.key} className={styles.field}>
                    <label className={styles.label}>
                      {field.label}
                      {field.required ? (
                        <span className={styles.req}> *</span>
                      ) : null}
                    </label>
                    {field.type === "select" && field.options ? (
                      <select
                        className={styles.select}
                        value={productFields[field.key] || ""}
                        onChange={(e) =>
                          setProductFields((f) => ({
                            ...f,
                            [field.key]: e.target.value,
                          }))
                        }
                      >
                        <option value="">Select…</option>
                        {field.options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={styles.input}
                        type={field.type === "number" ? "number" : "text"}
                        min={field.type === "number" ? 1 : undefined}
                        value={productFields[field.key] || ""}
                        placeholder={field.placeholder}
                        onChange={(e) =>
                          setProductFields((f) => ({
                            ...f,
                            [field.key]: e.target.value,
                          }))
                        }
                      />
                    )}
                  </div>
                ))}
                <div className={styles.field}>
                  <label className={styles.label}>Reorder level</label>
                  <input
                    className={styles.input}
                    type="number"
                    min={0}
                    value={reorderLevel}
                    onChange={(e) => setReorderLevel(e.target.value)}
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>&nbsp;</label>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={busy}
                    onClick={() =>
                      void postAction({
                        action: "create_item",
                        category: productCategory,
                        fields: productFields,
                        reorder_level: Number(reorderLevel) || 0,
                        track_serial: activeCategory.trackSerialDefault,
                        unit: activeCategory.unitDefault,
                      }).then((ok) => {
                        if (ok) {
                          setProductFields({});
                          setReorderLevel("2");
                        }
                      })
                    }
                  >
                    Add product
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && canManage && tab === "assets" ? (
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>Receive asset into stock</h2>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label className={styles.label}>Catalog item</label>
                  <select
                    className={styles.select}
                    value={assetForm.item_id}
                    onChange={(e) =>
                      setAssetForm((f) => ({ ...f, item_id: e.target.value }))
                    }
                  >
                    <option value="">Select item</option>
                    {itemOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Asset tag</label>
                  <input
                    className={styles.input}
                    value={assetForm.asset_tag}
                    onChange={(e) =>
                      setAssetForm((f) => ({
                        ...f,
                        asset_tag: e.target.value,
                      }))
                    }
                    placeholder="IT-LAP-001"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Serial</label>
                  <input
                    className={styles.input}
                    value={assetForm.serial_number}
                    onChange={(e) =>
                      setAssetForm((f) => ({
                        ...f,
                        serial_number: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Location</label>
                  <input
                    className={styles.input}
                    value={assetForm.location}
                    onChange={(e) =>
                      setAssetForm((f) => ({
                        ...f,
                        location: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>&nbsp;</label>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    disabled={busy}
                    onClick={() =>
                      void postAction({
                        action: "create_asset",
                        item_id: Number(assetForm.item_id),
                        asset_tag: assetForm.asset_tag,
                        serial_number: assetForm.serial_number || null,
                        location: assetForm.location || null,
                      }).then((ok) => {
                        if (ok) {
                          setAssetForm((f) => ({
                            ...f,
                            asset_tag: "",
                            serial_number: "",
                          }));
                        }
                      })
                    }
                  >
                    Receive asset
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {assignAsset ? (
            <div className={styles.card}>
              <h2 className={styles.cardTitle}>
                Assign {assignAsset.asset_tag} → employee
              </h2>
              <p className={styles.muted}>
                {assignAsset.item_name || "Asset"} · search name / P.Name / ID
              </p>
              <div className={styles.formGrid}>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <label className={styles.label}>Employee</label>
                  <input
                    className={styles.input}
                    value={empQuery}
                    onChange={(e) => {
                      setEmpQuery(e.target.value);
                      setSelectedEmp(null);
                    }}
                    placeholder="Type to search employees…"
                  />
                  {selectedEmp ? (
                    <div className={styles.picked}>
                      Selected: <b>{empLabel(selectedEmp)}</b>
                      {selectedEmp.department
                        ? ` · ${selectedEmp.department}`
                        : ""}{" "}
                      · ID {selectedEmp.id}
                    </div>
                  ) : (
                    <div className={styles.pickerList}>
                      {filteredEmployees.length === 0 ? (
                        <div className={styles.muted}>No matches</div>
                      ) : (
                        filteredEmployees.map((e) => (
                          <button
                            key={e.id}
                            type="button"
                            className={styles.pickerItem}
                            onClick={() => {
                              setSelectedEmp(e);
                              setEmpQuery(empLabel(e));
                            }}
                          >
                            <span>
                              <b>{empLabel(e)}</b>
                              <span className={styles.muted}>
                                {" "}
                                · ID {e.id}
                                {e.department ? ` · ${e.department}` : ""}
                              </span>
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Note</label>
                  <input
                    className={styles.input}
                    value={assignNotes}
                    onChange={(e) => setAssignNotes(e.target.value)}
                    placeholder="Optional"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>&nbsp;</label>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnPrimary}`}
                      disabled={busy || !selectedEmp}
                      onClick={() => void confirmAssign()}
                    >
                      Confirm assign
                    </button>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnGhost}`}
                      onClick={() => setAssignAsset(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && tab === "assets" ? (
            <div className={styles.card} style={{ padding: 0 }}>
              <div className={styles.tableWrap}>
                {assets.length === 0 ? (
                  <div className={styles.empty}>No assets yet.</div>
                ) : (
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Tag</th>
                        <th>Item</th>
                        <th>Serial</th>
                        <th>Status</th>
                        <th>Assignee</th>
                        <th>Location</th>
                        {canManage ? <th>Action</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {assets.map((a) => (
                        <tr key={a.id}>
                          <td>
                            <b>{a.asset_tag}</b>
                            <div className={styles.muted}>#{a.id}</div>
                          </td>
                          <td>
                            {a.item_name || "—"}
                            <div className={styles.muted}>{a.item_sku}</div>
                          </td>
                          <td>{a.serial_number || "—"}</td>
                          <td>
                            <span className={statusBadge(a.status)}>
                              {titleStatus(a.status)}
                            </span>
                          </td>
                          <td>
                            {a.assignee_name?.trim() || "—"}
                            {a.assignee_department ? (
                              <div className={styles.muted}>
                                {a.assignee_department}
                              </div>
                            ) : null}
                          </td>
                          <td>{a.location || "—"}</td>
                          {canManage ? (
                            <td>
                              <div className={styles.actions}>
                                {a.status === "in_stock" ||
                                a.status === "repair" ? (
                                  <button
                                    type="button"
                                    className={styles.miniBtn}
                                    onClick={() => openAssign(a)}
                                  >
                                    Assign
                                  </button>
                                ) : null}
                                {a.status === "assigned" ? (
                                  <button
                                    type="button"
                                    className={`${styles.miniBtn} ${styles.miniBtnDanger}`}
                                    disabled={busy}
                                    onClick={() =>
                                      void postAction({
                                        action: "return",
                                        asset_id: a.id,
                                        to_status: "in_stock",
                                      })
                                    }
                                  >
                                    Return
                                  </button>
                                ) : null}
                                {a.status !== "repair" &&
                                a.status !== "retired" &&
                                a.status !== "lost" ? (
                                  <button
                                    type="button"
                                    className={styles.miniBtn}
                                    disabled={busy}
                                    onClick={() =>
                                      void postAction({
                                        action: "set_status",
                                        asset_id: a.id,
                                        to_status: "repair",
                                      })
                                    }
                                  >
                                    Repair
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : null}

          {!loading && tab === "items" ? (
            <div className={styles.card} style={{ padding: 0 }}>
              <div className={styles.tableWrap}>
                {items.length === 0 ? (
                  <div className={styles.empty}>No catalog items yet.</div>
                ) : (
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Name</th>
                        <th>Category</th>
                        <th>Brand / Model</th>
                        <th>Key specs</th>
                        <th>In stock</th>
                        <th>Assigned</th>
                        <th>Reorder</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((i) => {
                        const low =
                          Number(i.reorder_level) > 0 &&
                          Number(i.assets_in_stock || 0) <=
                            Number(i.reorder_level);
                        const specsLine = formatSpecsSummary(i.category, i.specs);
                        return (
                          <tr key={i.id}>
                            <td>
                              <b>{i.sku}</b>
                            </td>
                            <td>{i.name}</td>
                            <td>{i.category}</td>
                            <td>
                              {[i.brand, i.model].filter(Boolean).join(" · ") ||
                                "—"}
                            </td>
                            <td className={styles.muted}>{specsLine || "—"}</td>
                            <td className={low ? styles.summaryWarn : undefined}>
                              {i.assets_in_stock ?? 0}
                            </td>
                            <td>{i.assets_assigned ?? 0}</td>
                            <td>{i.reorder_level ?? 0}</td>
                            <td>{i.assets_total ?? 0}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : null}

          {!loading && tab === "movements" ? (
            <div className={styles.card} style={{ padding: 0 }}>
              <div className={styles.tableWrap}>
                {movements.length === 0 ? (
                  <div className={styles.empty}>No movements yet.</div>
                ) : (
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Type</th>
                        <th>Item</th>
                        <th>Tag</th>
                        <th>Employee</th>
                        <th>Status</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movements.map((m) => (
                        <tr key={m.id}>
                          <td className={styles.muted}>
                            {String(m.created_at || "").slice(0, 19)}
                          </td>
                          <td>{m.movement_type}</td>
                          <td>
                            {m.item_name || "—"}
                            <div className={styles.muted}>{m.item_sku}</div>
                          </td>
                          <td>{m.asset_tag || "—"}</td>
                          <td>{m.employee_name?.trim() || "—"}</td>
                          <td>
                            {m.from_status || "—"} → {m.to_status || "—"}
                          </td>
                          <td>{m.notes || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : null}

          {!loading && tab === "reports" ? (
            <>
              <div className={styles.card}>
                <h2 className={styles.cardTitle}>Low stock alerts</h2>
                {lowStock.length === 0 ? (
                  <div className={styles.empty}>
                    No items below reorder level.
                  </div>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Item</th>
                          <th>SKU</th>
                          <th>In stock</th>
                          <th>Reorder at</th>
                          <th>Need</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lowStock.map((i) => (
                          <tr key={i.id}>
                            <td>{i.name}</td>
                            <td>{i.sku}</td>
                            <td className={styles.summaryWarn}>
                              {i.assets_in_stock}
                            </td>
                            <td>{i.reorder_level}</td>
                            <td>{i.deficit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className={styles.card}>
                <h2 className={styles.cardTitle}>By category</h2>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th>Catalog</th>
                        <th>Assets</th>
                        <th>In stock</th>
                        <th>Assigned</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(report?.byCategory || []).map((r) => (
                        <tr key={r.category}>
                          <td>{r.category}</td>
                          <td>{r.items}</td>
                          <td>{r.assets}</td>
                          <td>{r.in_stock}</td>
                          <td>{r.assigned}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className={styles.twoCol}>
                <div className={styles.card}>
                  <h2 className={styles.cardTitle}>By status</h2>
                  {(report?.byStatus || []).map((r) => (
                    <div key={r.status} className={styles.reportRow}>
                      <span>{titleStatus(r.status)}</span>
                      <b>{r.count}</b>
                    </div>
                  ))}
                  {!report?.byStatus?.length ? (
                    <div className={styles.empty}>No data</div>
                  ) : null}
                </div>
                <div className={styles.card}>
                  <h2 className={styles.cardTitle}>Assigned by department</h2>
                  {(report?.byDepartment || []).map((r) => (
                    <div key={r.department} className={styles.reportRow}>
                      <span>{r.department}</span>
                      <b>{r.count}</b>
                    </div>
                  ))}
                  {!report?.byDepartment?.length ? (
                    <div className={styles.empty}>No assignments</div>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}

          {!canManage && !loading && !error ? (
            <p className={styles.muted}>
              View-only. Enable <b>ops.inventory.manage</b> for create/assign.
            </p>
          ) : null}
        </div>
      </div>
    </OptionalAdminShell>
  );
}
