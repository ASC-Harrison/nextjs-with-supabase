import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";
import { createHash } from "node:crypto";

const KAYA_AREA = "Kaya / Case Picking";
const MAIN_SUPPLY_ID = "a09eb27b-e4a1-449a-8d2e-c45b24d6514f";

const IV_KIT_ID = "acaded5f-6a74-4b8d-b245-12fb9796f6c0";

async function pilotOwner(req: Request, supabase: ReturnType<typeof getServiceClient>) {
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const { data, error } = await supabase.auth.getUser(header.slice(7));
  return !error && data.user?.email?.trim().toLowerCase() === "hogstud800@gmail.com" ? data.user : null;
}

async function ivKitPilot(supabase: ReturnType<typeof getServiceClient>) {
  const [item, stock, orders, preview] = await Promise.all([
    supabase.from("items").select("unit,units_per_box,low_level,par_level").eq("id", IV_KIT_ID).eq("is_active", true).maybeSingle(),
    supabase.from("storage_inventory").select("on_hand").eq("storage_area_id", MAIN_SUPPLY_ID).eq("item_id", IV_KIT_ID).maybeSingle(),
    supabase.from("order_requests").select("status,unit,qty_actual_ordered,qty_requested,qty_actual_received").eq("item_id", IV_KIT_ID)
      .in("status", ["PENDING", "ORDERED", "AWAITING", "BACKORDERED", "ISSUE"]).limit(1000),
    supabase.rpc("iv_kit_replenishment_preview"),
  ]);
  if (item.error || stock.error || orders.error || preview.error || !preview.data || item.data?.unit !== "BX" || item.data.units_per_box !== 100 || !stock.data || orders.data.length >= 1000) return null;
  const onHand = Number(stock.data.on_hand);
  const low = Number(item.data.low_level);
  const par = Number(item.data.par_level);
  const orderUnitsMatch = orders.data.every(row => ["BX", "BOX", "BOXES"].includes(String(row.unit).trim().toUpperCase()));
  const onOrder = orderUnitsMatch ? orders.data.filter(row => row.status !== "ISSUE").reduce((sum, row) =>
    sum + Math.max(0, Number(row.qty_actual_ordered ?? row.qty_requested) - Number(row.qty_actual_received ?? 0)), 0) : null;
  const pending = orders.data.some(row => row.status === "PENDING" || row.status === "ISSUE");
  return { onHand, low, par, onOrder, pending, buildingOnHand: preview.data.buildingOnHand, enabled: preview.data.enabled, suggested: preview.data.suggested };
}

type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

function errorMessage(error: unknown, fallback = "Unknown error") {
  return error instanceof Error ? error.message : fallback;
}

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ||
              process.env.SUPABASE_SERVICE_KEY ||
              process.env.SUPABASE_SERVICE_ROLE;
  if (!url || !key) throw new Error("Missing service role key");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function sendRestockPush(supabase: ReturnType<typeof getServiceClient>, payload: { item_name: string; reference_number: string | null; requested_by: string; requested_from: string }) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "BMSdz66vdOV6IRhh5ObmNo8hnU8YlznA3mTxP22SG1JmRrSEhyeurlf5g2qKezphEc76qAjfIkBD9vI2PY9PNJI";
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:hogstud800@gmail.com";

  if (!privateKey) {
    console.error("Restock push skipped: VAPID_PRIVATE_KEY is not configured");
    return { sent: 0, failed: 0, configured: false };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  // Incoming requests go to receiving administrators, not every requester who enables alerts.
  const { data: admins, error: adminError } = await supabase.from("app_user_roles").select("user_id").eq("role", "admin");
  if (adminError || !admins?.length) return { sent: 0, failed: 0, configured: true };
  const { data: subscriptions, error } = await supabase
    .from("push_subscriptions")
    .select("endpoint,p256dh,auth")
    .in("user_id", admins.map(row => row.user_id));

  if (error) {
    console.error("Unable to load push subscriptions:", error.message);
    return { sent: 0, failed: 0, configured: true };
  }

  let sent = 0;
  let failed = 0;
  const body = JSON.stringify({
    title: "🔔 Restock Requested",
    body: `${payload.item_name} · Ref: ${payload.reference_number || "Not set"} · requested by ${payload.requested_by} from ${payload.requested_from}`,
    url: "/restock-requests",
    tag: `restock-${Date.now()}`,
  });

  await Promise.all(((subscriptions ?? []) as PushSubscriptionRow[]).map(async (sub) => {
    try {
      await webpush.sendNotification({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      }, body);
      sent++;
    } catch (error: unknown) {
      failed++;
      const statusCode = typeof error === "object" && error !== null && "statusCode" in error
        ? Number(error.statusCode)
        : undefined;
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      } else {
        console.error("Push send failed:", errorMessage(error));
      }
    }
  }));

  return { sent, failed, configured: true };
}

// The database records exactly one confirmation per restock request. A claim
// prevents two simultaneous confirmations from sending the same push twice.
async function notifyRestockReady(supabase: ReturnType<typeof getServiceClient>, id: string) {
  try {
    const claim = await supabase.from("restock_ready_notifications")
      .update({ push_status: "sending" }).eq("request_id", id).eq("push_status", "queued")
      .select("request_id,user_id,item_name,requested_from").maybeSingle();
    if (claim.error) throw claim.error;
    if (!claim.data) return;
    const ready = claim.data;
    const finish = async (status: string) => {
      const result = await supabase.from("restock_ready_notifications").update({ push_status: status }).eq("request_id", id);
      if (result.error) console.error("Restock confirmation status:", result.error.message);
    };
    try {
      const [request, role, subscriptions] = await Promise.all([
        supabase.from("restock_requests").select("requester_device_hash").eq("id", id).maybeSingle(),
        supabase.from("app_user_roles").select("role").eq("user_id", ready.user_id).in("role", ["admin","staff","preop","kaya"]).limit(1).maybeSingle(),
        supabase.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", ready.user_id),
      ]);
      if (request.error || role.error || subscriptions.error) throw new Error("Could not load requester notification settings");
      // Some departments share a login. Never send a personal confirmation to all
      // devices on that login; use only the device registered when the request was made.
      const hash = request.data?.requester_device_hash;
      const target = (subscriptions.data ?? []).find(sub => hash && createHash("sha256").update(sub.endpoint).digest("hex") === hash);
      if (!role.data || !target) { await finish("unavailable"); return; }
      const privateKey = process.env.VAPID_PRIVATE_KEY;
      if (!privateKey) { await finish("unavailable"); return; }
      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "BMSdz66vdOV6IRhh5ObmNo8hnU8YlznA3mTxP22SG1JmRrSEhyeurlf5g2qKezphEc76qAjfIkBD9vI2PY9PNJI";
      const subject = process.env.VAPID_SUBJECT || "mailto:hogstud800@gmail.com";
      const url = ready.requested_from === KAYA_AREA ? "/kaya" : ready.requested_from === "Anesthesia" ? "/anesthesia" : ready.requested_from === "Pre-Op Testing" ? "/preop-testing" : "/preop";
      try {
        await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify({ title: "✅ Supplies Restocked", body: ready.item_name + " has been restocked and is ready.", url, tag: "restocked-" + id }),
          { vapidDetails: { subject, publicKey, privateKey }, TTL: 86400, timeout: 5000 });
        await finish("sent");
      } catch (error: unknown) {
        const code = typeof error === "object" && error !== null && "statusCode" in error ? Number(error.statusCode) : undefined;
        if (code === 404 || code === 410) await supabase.from("push_subscriptions").delete().eq("endpoint", target.endpoint).eq("user_id", ready.user_id);
        await finish("failed");
      }
    } catch (error: unknown) {
      console.error("Unable to send restock confirmation:", errorMessage(error));
      await finish("failed");
    }
  } catch (error: unknown) {
    // The restock transaction already succeeded; never turn a push failure into
    // an inventory failure. The persistent in-app confirmation is still available.
    console.error("Restock confirmation:", errorMessage(error));
  }
}

export async function GET(req: Request) {
  try {
    const supabase = getServiceClient();
    let query = supabase
      .from("restock_requests")
      .select("id,item_id,item_name,requested_by,requested_from,notes,status,created_at,resolved_at,resolved_by")
      .order("created_at", { ascending: false })
      .limit(200);

    if (req.headers.get("x-asc-role") === "kaya") {
      query = query.eq("requested_from", KAYA_AREA);
    }

    const { data, error } = await query;
    if (error) return NextResponse.json({ ok: false, error: error.message });

    const itemIds = Array.from(new Set((data ?? []).map((request) => request.item_id).filter(Boolean)));
    const mainOnHandByItem = new Map<string, number>();
    const referenceByItem = new Map<string, string | null>();
    const vendorByItem = new Map<string, string | null>();

    if (itemIds.length > 0) {
      const { data: itemRows, error: itemError } = await supabase
        .from("items")
        .select("id,reference_number,vendor")
        .in("id", itemIds);

      if (itemError) {
        return NextResponse.json({ ok: false, error: itemError.message });
      }

      for (const row of itemRows ?? []) {
        referenceByItem.set(row.id, row.reference_number || null);
        vendorByItem.set(row.id, row.vendor || null);
      }

      const { data: inventoryRows, error: inventoryError } = await supabase
        .from("storage_inventory")
        .select("item_id,on_hand")
        .eq("storage_area_id", MAIN_SUPPLY_ID)
        .in("item_id", itemIds);

      if (inventoryError) {
        return NextResponse.json({ ok: false, error: inventoryError.message });
      }

      for (const row of inventoryRows ?? []) {
        mainOnHandByItem.set(row.item_id, Number(row.on_hand) || 0);
      }
    }

    const enriched = (data ?? []).map((request) => ({
      ...request,
      reference_number: request.item_id ? (referenceByItem.get(request.item_id) ?? null) : null,
      vendor: request.item_id ? (vendorByItem.get(request.item_id) ?? null) : null,
      main_on_hand: request.item_id ? (mainOnHandByItem.get(request.item_id) ?? 0) : null,
    }));

    const ivPilot = await pilotOwner(req, supabase) ? await ivKitPilot(supabase) : null;
    return NextResponse.json({ ok: true, data: enriched, iv_pilot: ivPilot });
  } catch (error: unknown) {
    return NextResponse.json({ ok: false, error: errorMessage(error) });
  }
}

export async function POST(req: Request) {
  try {
    const { item_id, item_name, requested_by, requested_from, requester_push_endpoint } = await req.json();
    const requesterUserId = req.headers.get("x-asc-user-id");
    if (!requesterUserId) return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
    const role = req.headers.get("x-asc-role");
    const userEmail = req.headers.get("x-asc-user-email");
    if (!item_name || (!requested_by && role !== "kaya")) {
      return NextResponse.json({ ok: false, error: "Missing item_name or requested_by" });
    }

    const supabase = getServiceClient();
    const from = role === "kaya" ? KAYA_AREA : (requested_from || "Pre-Op/PACU");
    const requester = role === "kaya" ? (userEmail || "Kaya") : requested_by;
    let referenceNumber: string | null = null;
    if (item_id) {
      const { data: item } = await supabase
        .from("items")
        .select("reference_number")
        .eq("id", item_id)
        .maybeSingle();
      referenceNumber = item?.reference_number || null;
    }
    let requesterDeviceHash: string | null = null;
    if (typeof requester_push_endpoint === "string" && requester_push_endpoint.length <= 4096) {
      const registered = await supabase.from("push_subscriptions").select("endpoint").eq("user_id", requesterUserId).eq("endpoint", requester_push_endpoint).maybeSingle();
      if (!registered.error && registered.data) requesterDeviceHash = createHash("sha256").update(registered.data.endpoint).digest("hex");
    }
    const { error } = await supabase.from("restock_requests").insert({
      item_id: item_id || null,
      item_name,
      requested_by: requester,
      requester_user_id: requesterUserId,
      requester_device_hash: requesterDeviceHash,
      requested_from: from,
      status: "PENDING",
    });

    if (error) return NextResponse.json({ ok: false, error: error.message });

    // A notification failure must never prevent the restock request itself from being saved.
    const push = await sendRestockPush(supabase, { item_name, reference_number: referenceNumber, requested_by: requester, requested_from: from });
    return NextResponse.json({ ok: true, push });
  } catch (error: unknown) {
    return NextResponse.json({ ok: false, error: errorMessage(error) });
  }
}

const VALID_STATUSES = ["PENDING", "SEEN", "IN_ROUTE", "DELAYED", "RESTOCKED", "OUT_OF_STOCK"];

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const supabase = getServiceClient();

    if (body.fulfill_iv_kit_box === true) {
      const actor = await pilotOwner(req, supabase);
      if (!actor) return NextResponse.json({ ok: false, error: "Sign in as the inventory owner." }, { status: 403 });
      const id = typeof body.id === "string" ? body.id : "";
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
        return NextResponse.json({ ok: false, error: "Invalid restock request." }, { status: 400 });
      }
      const result = await supabase.rpc("fulfill_preop_iv_start_kit_with_draft", { p_request: id, p_actor: actor.email, p_user_id: actor.id });
      if (result.error) return NextResponse.json({ ok: false, error: result.error.message }, { status: 409 });
      await notifyRestockReady(supabase, id);
      return NextResponse.json({ ok: true, ...result.data });
    }

    if (body.mark_all_seen) {
      const { error } = await supabase
        .from("restock_requests")
        .update({ status: "SEEN" })
        .eq("status", "PENDING");
      if (error) return NextResponse.json({ ok: false, error: error.message });
      return NextResponse.json({ ok: true });
    }

    if (body.take_out_inventory) {
      const id = String(body.id ?? "").trim();
      const qty = Number(body.qty);
      const changedBy = String(body.changed_by ?? "Admin").trim() || "Admin";

      if (!id) {
        return NextResponse.json({ ok: false, error: "Missing request id" }, { status: 400 });
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        return NextResponse.json({ ok: false, error: "Quantity must be a whole number greater than 0" }, { status: 400 });
      }

      const { data: restockRequest, error: requestError } = await supabase
        .from("restock_requests")
        .select("id,item_id,item_name,requested_from")
        .eq("id", id)
        .maybeSingle();

      if (requestError) {
        return NextResponse.json({ ok: false, error: requestError.message }, { status: 400 });
      }
      if (!restockRequest?.item_id) {
        return NextResponse.json({ ok: false, error: "This request is not linked to an inventory item" }, { status: 400 });
      }

      const { data: mainInventory, error: inventoryError } = await supabase
        .from("storage_inventory")
        .select("on_hand")
        .eq("storage_area_id", MAIN_SUPPLY_ID)
        .eq("item_id", restockRequest.item_id)
        .maybeSingle();

      if (inventoryError) {
        return NextResponse.json({ ok: false, error: inventoryError.message }, { status: 400 });
      }

      const available = Number(mainInventory?.on_hand ?? 0);
      if (qty > available) {
        return NextResponse.json(
          { ok: false, error: `Only ${available} available in Main Supply` },
          { status: 409 }
        );
      }

      const { data: transactionData, error: transactionError } = await supabase.rpc("apply_inventory_tx", {
        p_mode: "USE",
        p_target_area: MAIN_SUPPLY_ID,
        p_item: restockRequest.item_id,
        p_qty: qty,
        p_main_area: MAIN_SUPPLY_ID,
      });

      if (transactionError) {
        return NextResponse.json({ ok: false, error: transactionError.message }, { status: 400 });
      }

      const transaction = Array.isArray(transactionData) ? transactionData[0] : transactionData;
      const mainOnHand = Number(transaction?.target_on_hand ?? transaction?.main_on_hand ?? (available - qty));

      const { data: buildingTotal } = await supabase
        .from("building_totals")
        .select("building_on_hand")
        .eq("item_id", restockRequest.item_id)
        .maybeSingle();

      const historyResult = await supabase.from("inventory_history").insert({
        item_id: restockRequest.item_id,
        item_name: restockRequest.item_name,
        on_hand: Number(buildingTotal?.building_on_hand ?? mainOnHand),
        changed_by: changedBy,
        change_type: "USE",
      });

      const auditResult = await supabase.from("audit_log").insert({
        staff: changedBy,
        action: "RESTOCK_REQUEST_TAKE_OUT",
        details: `Qty=${qty} Item=${restockRequest.item_name} From=MAIN SUPPLY Request=${id}`,
        area_name: "MAIN SUPPLY",
      });

      const warnings = [historyResult.error?.message, auditResult.error?.message].filter(Boolean);
      return NextResponse.json({ ok: true, main_on_hand: mainOnHand, warnings });
    }

    const { id, status, resolved_by } = body;
    if (!id) return NextResponse.json({ ok: false, error: "Missing id" });
    if (!VALID_STATUSES.includes(status)) return NextResponse.json({ ok: false, error: "Invalid status" }, { status: 400 });
    const newStatus = status;

    const update: Record<string, string> = { status: newStatus };
    if (newStatus === "RESTOCKED" || newStatus === "OUT_OF_STOCK") {
      update.resolved_at = new Date().toISOString();
      update.resolved_by = resolved_by || "Admin";
    }

    const { error } = await supabase.from("restock_requests").update(update).eq("id", id);
    if (error) return NextResponse.json({ ok: false, error: error.message });
    if (newStatus === "RESTOCKED") await notifyRestockReady(supabase, id);
    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    return NextResponse.json({ ok: false, error: errorMessage(error) });
  }
}
