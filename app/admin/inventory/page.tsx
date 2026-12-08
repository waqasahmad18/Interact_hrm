"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import OptionalAdminShell from "@/app/components/OptionalAdminShell";
import { toastError, toastSuccess } from "@/lib/app-toast";
import styles from "./inventory.module.css";

type TabId = "assets" | "items" | "movements";

type ItemRow = {
  id: number;
  sku: string;
  name: string;
  category: string;
  brand?: string | null;
  model?: string | null;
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

type Summary = {
  items: number;
  assets: number;
  in_stock: number;
  assigned: number;
  repair: number;
};

function viewerHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const id =
    localStorage.getItem("employeeId") ||
    localStorage.getItem("loginId") ||
    "";
  return id
    ? {
        "x-employee-id": id,
        "x-hrm-employee-id": id,
      }
    : {};
}

function viewerId(): string {
  if (typeof window === "undefined") return "";
  return (
    localStorage.getItem("employeeId") ||
    localStorage.getItem("loginId") ||
    ""
  );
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
  });
  const [items, setItems] = useState<ItemRow[]>([]);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);

  const [itemForm, setItemForm] = useState({
    sku: "",
    name: "",
    category: "Hardware",
    brand: "",
    model: "",
  });
  const [assetForm, setAssetForm] = useState({
    item_id: "",
    asset_tag: "",
    serial_number: "",
    location: "IT Store",
  });
  const [assignForm, setAssignForm] = useState({
    asset_id: "",
    employee_id: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const params = new URLSearchParams({
        view: "overview",
        viewerId: viewerId(),
      });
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
        return;
      }
      setCanManage(Boolean(data.canManage));
      setSummary(
        data.summary || {
          items: 0,
          assets: 0,
          in_stock: 0,
          assigned: 0,
          repair: 0,
        },
      );
      setItems(Array.isArray(data.items) ? data.items : []);
      setAssets(Array.isArray(data.assets) ? data.assets : []);
      setMovements(Array.isArray(data.movements) ? data.movements : []);
      if (Array.isArray(data.items) && data.items[0]) {
        setAssetForm((f) =>
          f.item_id ? f : { ...f, item_id: String(data.items[0].id) },
        );
      }
    } catch {
      setError("Network error loading inventory");
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const itemOptions = useMemo(
    () =>
      items.map((i) => ({
        value: String(i.id),
        label: `${i.name} (${i.sku})`,
      })),
    [items],
  );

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

  return (
    <OptionalAdminShell>
      <div className={styles.page}>
        <div className={styles.inner}>
          <h1 className={styles.title}>Inventory</h1>
          <p className={styles.subtitle}>
            IT assets — catalog, stock units, assign to employees, and movement
            history. Grant <b>ops.inventory.view / manage</b> in System Control
            for IT roles.
          </p>

          {error ? <p className={styles.error}>{error}</p> : null}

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
              <div className={styles.summaryLabel}>Repair</div>
              <div className={styles.summaryValue}>{summary.repair}</div>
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
                ["items", "Catalog"],
                ["movements", "History"],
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
              <h2 className={styles.cardTitle}>Add catalog item</h2>
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label className={styles.label}>SKU</label>
                  <input
                    className={styles.input}
                    value={itemForm.sku}
                    onChange={(e) =>
                      setItemForm((f) => ({ ...f, sku: e.target.value }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Name</label>
                  <input
                    className={styles.input}
                    value={itemForm.name}
                    onChange={(e) =>
                      setItemForm((f) => ({ ...f, name: e.target.value }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Category</label>
                  <input
                    className={styles.input}
                    value={itemForm.category}
                    onChange={(e) =>
                      setItemForm((f) => ({ ...f, category: e.target.value }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Brand</label>
                  <input
                    className={styles.input}
                    value={itemForm.brand}
                    onChange={(e) =>
                      setItemForm((f) => ({ ...f, brand: e.target.value }))
                    }
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Model</label>
                  <input
                    className={styles.input}
                    value={itemForm.model}
                    onChange={(e) =>
                      setItemForm((f) => ({ ...f, model: e.target.value }))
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
                        action: "create_item",
                        ...itemForm,
                      }).then((ok) => {
                        if (ok) {
                          setItemForm({
                            sku: "",
                            name: "",
                            category: "Hardware",
                            brand: "",
                            model: "",
                          });
                        }
                      })
                    }
                  >
                    Add item
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && canManage && tab === "assets" ? (
            <>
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

              <div className={styles.card}>
                <h2 className={styles.cardTitle}>Assign asset to employee</h2>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label className={styles.label}>Asset ID</label>
                    <input
                      className={styles.input}
                      value={assignForm.asset_id}
                      onChange={(e) =>
                        setAssignForm((f) => ({
                          ...f,
                          asset_id: e.target.value,
                        }))
                      }
                      placeholder="From assets table"
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Employee ID</label>
                    <input
                      className={styles.input}
                      value={assignForm.employee_id}
                      onChange={(e) =>
                        setAssignForm((f) => ({
                          ...f,
                          employee_id: e.target.value,
                        }))
                      }
                      placeholder="e.g. 97"
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>Note</label>
                    <input
                      className={styles.input}
                      value={assignForm.notes}
                      onChange={(e) =>
                        setAssignForm((f) => ({ ...f, notes: e.target.value }))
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
                          action: "assign",
                          asset_id: Number(assignForm.asset_id),
                          employee_id: Number(assignForm.employee_id),
                          notes: assignForm.notes || null,
                        }).then((ok) => {
                          if (ok) {
                            setAssignForm({
                              asset_id: "",
                              employee_id: "",
                              notes: "",
                            });
                          }
                        })
                      }
                    >
                      Assign
                    </button>
                  </div>
                </div>
              </div>
            </>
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
                        <th>ID</th>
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
                          <td>{a.id}</td>
                          <td>
                            <b>{a.asset_tag}</b>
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
                                {a.status !== "assigned" ? (
                                  <button
                                    type="button"
                                    className={styles.miniBtn}
                                    onClick={() =>
                                      setAssignForm((f) => ({
                                        ...f,
                                        asset_id: String(a.id),
                                      }))
                                    }
                                  >
                                    Use ID
                                  </button>
                                ) : (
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
                                )}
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
                        <th>Stock</th>
                        <th>Assigned</th>
                        <th>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((i) => (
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
                          <td>{i.assets_in_stock ?? 0}</td>
                          <td>{i.assets_assigned ?? 0}</td>
                          <td>{i.assets_total ?? 0}</td>
                        </tr>
                      ))}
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

          {!canManage && !loading && !error ? (
            <p className={styles.muted}>
              View-only. Ask admin to enable{" "}
              <b>ops.inventory.manage</b> for create/assign actions.
            </p>
          ) : null}
        </div>
      </div>
    </OptionalAdminShell>
  );
}
