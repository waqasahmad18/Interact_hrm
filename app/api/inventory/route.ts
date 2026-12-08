import { NextRequest, NextResponse } from "next/server";
import {
  assignInventoryAsset,
  buildInventoryReport,
  createInventoryAsset,
  createInventoryItem,
  listInventoryAssets,
  listInventoryItems,
  listRecentMovements,
  markAssetStatus,
  returnInventoryAsset,
  seedDemoLaptop,
  viewerInventoryAccess,
  type AssetStatus,
} from "@/lib/inventory";
import { isAdminLoginId } from "@/lib/admin-settings";
import {
  getProductCategory,
  validateProductPayload,
} from "@/lib/inventory-product-fields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function viewerIdFrom(req: NextRequest, body?: Record<string, unknown>): string {
  return String(
    body?.viewerId ??
      body?.viewer_id ??
      req.nextUrl.searchParams.get("viewerId") ??
      req.headers.get("x-employee-id") ??
      req.headers.get("x-hrm-employee-id") ??
      "",
  ).trim();
}

function isAdminPortalRequest(
  req: NextRequest,
  body?: Record<string, unknown>,
): boolean {
  if (req.headers.get("x-hrm-portal") === "admin") return true;
  const loginId = String(
    body?.loginId ??
      req.nextUrl.searchParams.get("loginId") ??
      req.headers.get("x-hrm-login-id") ??
      "",
  ).trim();
  return Boolean(loginId && isAdminLoginId(loginId));
}

export async function GET(req: NextRequest) {
  try {
    const viewerId = viewerIdFrom(req);
    const access = await viewerInventoryAccess(viewerId, {
      isAdminPortal: isAdminPortalRequest(req),
    });
    if (!access.ok) {
      return NextResponse.json(
        { success: false, error: access.error || "Forbidden" },
        { status: 403 },
      );
    }

    const { searchParams } = req.nextUrl;
    const view = String(searchParams.get("view") || "overview").toLowerCase();
    const q = String(searchParams.get("q") || "").trim();
    const status = String(searchParams.get("status") || "").trim();
    const category = String(searchParams.get("category") || "").trim();
    const itemId = Number(searchParams.get("item_id") || 0) || undefined;
    const employeeId = Number(searchParams.get("employee_id") || 0) || undefined;

    if (view === "items") {
      const items = await listInventoryItems({
        q: q || undefined,
        category: category || undefined,
        activeOnly: searchParams.get("all") !== "1",
      });
      return NextResponse.json({
        success: true,
        items,
        canManage: access.canManage,
      });
    }

    if (view === "assets") {
      const assets = await listInventoryAssets({
        q: q || undefined,
        status: status || undefined,
        item_id: itemId,
        employee_id: employeeId,
      });
      return NextResponse.json({
        success: true,
        assets,
        canManage: access.canManage,
      });
    }

    if (view === "movements") {
      const movements = await listRecentMovements(
        Number(searchParams.get("limit") || 40) || 40,
      );
      return NextResponse.json({
        success: true,
        movements,
        canManage: access.canManage,
      });
    }

    const [items, assets, movements] = await Promise.all([
      listInventoryItems({ q: q || undefined }),
      listInventoryAssets({
        q: q || undefined,
        status: status || undefined,
      }),
      listRecentMovements(25),
    ]);

    const report = buildInventoryReport({ items, assets });
    const summary = {
      items: items.length,
      assets: assets.length,
      in_stock: assets.filter((a) => a.status === "in_stock").length,
      assigned: assets.filter((a) => a.status === "assigned").length,
      repair: assets.filter((a) => a.status === "repair").length,
      low_stock: report.lowStock.length,
    };

    return NextResponse.json({
      success: true,
      summary,
      items,
      assets,
      movements,
      report,
      lowStock: report.lowStock,
      canManage: access.canManage,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const viewerId = viewerIdFrom(req, body);
    const access = await viewerInventoryAccess(viewerId, {
      isAdminPortal: isAdminPortalRequest(req, body),
    });
    if (!access.canManage) {
      return NextResponse.json(
        { success: false, error: "Inventory manage permission required" },
        { status: 403 },
      );
    }

    const action = String(body.action || "create_item").toLowerCase();
    const actorId = /^\d+$/.test(viewerId) ? Number(viewerId) : null;

    if (action === "seed_demo") {
      const seeded = await seedDemoLaptop(actorId);
      return NextResponse.json({ success: true, ...seeded });
    }

    if (action === "create_item") {
      const category = String(body.category || "Other").trim() || "Other";
      const fieldValues =
        body.fields && typeof body.fields === "object"
          ? (body.fields as Record<string, string>)
          : {
              sku: String(body.sku || ""),
              name: String(body.name || ""),
              brand: String(body.brand || ""),
              model: String(body.model || ""),
              ...(body.specs && typeof body.specs === "object"
                ? Object.fromEntries(
                    Object.entries(body.specs as Record<string, unknown>).map(
                      ([k, v]) => [k, String(v ?? "")],
                    ),
                  )
                : {}),
            };
      const validated = validateProductPayload({
        category,
        values: fieldValues,
      });
      if (!validated.ok) {
        return NextResponse.json(
          { success: false, error: validated.error },
          { status: 400 },
        );
      }
      const catDef = getProductCategory(category);
      const id = await createInventoryItem({
        sku: String(fieldValues.sku || body.sku || ""),
        name: String(fieldValues.name || body.name || ""),
        category,
        brand: String(fieldValues.brand || body.brand || ""),
        model: String(fieldValues.model || body.model || ""),
        description:
          body.description != null ? String(body.description) : null,
        specs: validated.specs,
        unit:
          body.unit != null
            ? String(body.unit)
            : catDef.unitDefault,
        track_serial:
          body.track_serial != null
            ? body.track_serial !== false
            : catDef.trackSerialDefault,
        reorder_level: Number(body.reorder_level) || 0,
        created_by_employee_id: actorId,
      });
      return NextResponse.json({ success: true, id });
    }

    if (action === "create_asset") {
      const id = await createInventoryAsset({
        item_id: Number(body.item_id),
        asset_tag: String(body.asset_tag || ""),
        serial_number: body.serial_number != null ? String(body.serial_number) : null,
        location: body.location != null ? String(body.location) : null,
        notes: body.notes != null ? String(body.notes) : null,
        purchase_date: body.purchase_date != null ? String(body.purchase_date) : null,
        purchase_cost:
          body.purchase_cost != null && body.purchase_cost !== ""
            ? Number(body.purchase_cost)
            : null,
        created_by_employee_id: actorId,
      });
      return NextResponse.json({ success: true, id });
    }

    if (action === "assign") {
      await assignInventoryAsset({
        asset_id: Number(body.asset_id),
        employee_id: Number(body.employee_id),
        actor_employee_id: actorId,
        notes: body.notes != null ? String(body.notes) : null,
        location: body.location != null ? String(body.location) : null,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "return") {
      await returnInventoryAsset({
        asset_id: Number(body.asset_id),
        actor_employee_id: actorId,
        notes: body.notes != null ? String(body.notes) : null,
        location: body.location != null ? String(body.location) : null,
        to_status: (body.to_status as AssetStatus) || "in_stock",
      });
      return NextResponse.json({ success: true });
    }

    if (action === "set_status") {
      await markAssetStatus({
        asset_id: Number(body.asset_id),
        to_status: body.to_status as AssetStatus,
        actor_employee_id: actorId,
        notes: body.notes != null ? String(body.notes) : null,
        location: body.location != null ? String(body.location) : null,
      });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json(
      { success: false, error: `Unknown action: ${action}` },
      { status: 400 },
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const conflict = /Duplicate|unique/i.test(msg);
    return NextResponse.json(
      { success: false, error: msg },
      { status: conflict ? 409 : 500 },
    );
  }
}
