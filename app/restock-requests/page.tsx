"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { useCloudOrderDraft } from "@/lib/useCloudOrderDraft";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

type Request = {
  id: string;
  item_id: string;
  item_name: string;
  reference_number: string | null;
  vendor: string | null;
  requested_by: string;
  requested_from: string;
  status: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  main_on_hand: number | null;
};

type IVKitPilot = { onHand: number; low: number; par: number; onOrder: number | null; pending: boolean; suggested: number | null; enabled: boolean; buildingOnHand: number };
const IV_KIT_ID = "acaded5f-6a74-4b8d-b245-12fb9796f6c0";

const CSS = `
  *,*::before,*::after{box-sizing:border-box;}
  body{margin:0;background:#0a0f1e;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',sans-serif;}
  .root{min-height:100vh;background:#0a0f1e;color:#f0f6ff;padding:0 0 60px;}
  .header{background:linear-gradient(135deg,#162032,#111827);border-bottom:1px solid #1e3a5f;padding:16px;position:sticky;top:0;z-index:40;}
  .header-top{display:flex;align-items:center;justify-content:space-between;max-width:700px;margin:0 auto;}
  .header-title{font-size:20px;font-weight:900;color:#f0f6ff;}
  .back-btn{background:#1e2d42;border:1px solid #1e3a5f;border-radius:8px;padding:6px 12px;font-size:12px;font-weight:600;color:#94a3b8;cursor:pointer;font-family:inherit;}
  .wrap{max-width:700px;margin:0 auto;padding:16px;}
  .stats-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:16px;}
  .stat{background:#162032;border:1px solid #1e3a5f;border-radius:12px;padding:14px;text-align:center;}
  .stat-val{font-size:24px;font-weight:900;}
  .stat-lbl{font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;margin-top:2px;}
  .req-card{background:#162032;border:1px solid rgba(168,85,247,0.3);border-radius:14px;padding:14px;margin-bottom:10px;}
  .req-card.done{border-color:rgba(16,185,129,0.3);opacity:0.6;}
  .req-card.oos{border-color:rgba(239,68,68,0.3);opacity:0.7;}
  .req-name{font-size:14px;font-weight:800;color:#f0f6ff;margin-bottom:4px;}
  .req-ref{display:inline-block;margin:1px 0 6px;padding:4px 8px;border-radius:7px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.28);color:#fde68a;font-size:11px;font-weight:900;letter-spacing:.15px;}
  .req-meta{font-size:11px;color:#64748b;line-height:1.6;}
  .btn{border-radius:10px;padding:8px 14px;font-size:12px;font-weight:800;cursor:pointer;border:none;font-family:inherit;}
  .btn-green{background:rgba(16,185,129,0.2);color:#6ee7b7;border:1px solid rgba(16,185,129,0.3);}
  .btn-blue{background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid rgba(59,130,246,0.3);}
  .btn-red{background:rgba(239,68,68,0.15);color:#fca5a5;border:1px solid rgba(239,68,68,0.3);}
  .btn-orange{background:rgba(245,158,11,0.16);color:#fcd34d;border:1px solid rgba(245,158,11,0.35);}
  .btn-purple{background:linear-gradient(135deg,#7c3aed,#9333ea);color:#fff;border:1px solid rgba(216,180,254,0.35);box-shadow:0 6px 18px rgba(124,58,237,0.2);}
  .btn-order{background:linear-gradient(135deg,#9d2235,#be123c);color:#fff;border:1px solid rgba(254,202,202,.35);box-shadow:0 6px 18px rgba(157,34,53,.2);}
  .btn-order.added{background:rgba(16,185,129,.16);color:#6ee7b7;border-color:rgba(16,185,129,.3);box-shadow:none;}
  .order-add{display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap;width:100%;padding:9px;background:rgba(200,16,46,.06);border:1px solid rgba(248,113,113,.16);border-radius:11px;}
  .order-qty-label{font-size:9px;font-weight:900;color:#fecaca;text-transform:uppercase;letter-spacing:.45px;margin-bottom:4px;}
  .order-add .btn-order{min-height:36px;flex:1;min-width:170px;}
  .btn:disabled{opacity:0.45;cursor:not-allowed;box-shadow:none;}
  .btn-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;}
  .takeout{margin-top:12px;padding:12px;background:#101827;border:1px solid rgba(168,85,247,0.28);border-radius:12px;}
  .takeout-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;}
  .takeout-label{font-size:11px;font-weight:800;color:#a78bfa;text-transform:uppercase;letter-spacing:0.45px;}
  .takeout-count{font-size:12px;color:#cbd5e1;}
  .takeout-count strong{font-size:16px;color:#f0f6ff;}
  .takeout-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .qty-control{display:flex;align-items:center;border:1px solid #334155;border-radius:10px;overflow:hidden;background:#0a0f1e;}
  .qty-btn{width:36px;height:36px;border:0;background:#1e293b;color:#f0f6ff;font-size:20px;font-weight:800;cursor:pointer;}
  .qty-btn:disabled{opacity:0.35;cursor:not-allowed;}
  .qty-input{width:48px;height:36px;border:0;border-left:1px solid #334155;border-right:1px solid #334155;background:#0a0f1e;color:#fff;text-align:center;font-size:15px;font-weight:900;font-family:inherit;}
  .takeout-msg{margin-top:8px;font-size:11px;font-weight:700;color:#6ee7b7;}
  .badge{display:inline-block;font-size:10px;font-weight:800;padding:2px 8px;border-radius:20px;margin-bottom:4px;}
  .badge-route{background:rgba(59,130,246,0.15);color:#93c5fd;border:1px solid rgba(59,130,246,0.3);}
  .badge-delay{background:rgba(245,158,11,0.15);color:#fcd34d;border:1px solid rgba(245,158,11,0.35);}
  .empty{text-align:center;padding:48px;color:#334155;font-size:13px;}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:0.4}}
  .skel{animation:pulse 1.5s infinite;background:#162032;border-radius:10px;}
`;

export default function RestockRequestsPage() {
  const router = useRouter();
  const orderDraft = useCloudOrderDraft(supabase);
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [ivPilot, setIvPilot] = useState<IVKitPilot | null>(null);
  const [ivRefillMessage, setIvRefillMessage] = useState("");
  const [staffName, setStaffName] = useState("Admin");
  const [updating, setUpdating] = useState<string | null>(null);
  const [takingOut, setTakingOut] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [takeOutMessages, setTakeOutMessages] = useState<Record<string, string>>({});
  const [addingToOrderList, setAddingToOrderList] = useState<string | null>(null);
  const [orderQuantities, setOrderQuantities] = useState<Record<string, number>>({});

  useEffect(() => {
    supabase.auth.getSession().then(({data}) => {
      if(data.session?.user) setStaffName(data.session.user.user_metadata?.full_name || data.session.user.email || "Admin");
    });
    // Mark all pending as SEEN when admin opens this page, then load
    fetch("/api/restock-request", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mark_all_seen: true }),
    }).finally(loadRequests);

    const channel = supabase
      .channel("restock_requests_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "restock_requests" }, () => {
        loadRequests();
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, []);

  async function loadRequests() {
    const { data: { session } } = await supabase.auth.getSession();
    const headers: Record<string,string> = session ? { Authorization: `Bearer ${session.access_token}` } : {};
    const res = await fetch("/api/restock-request", { headers, cache: "no-store" });
    const json = await res.json();
    if (json.ok && json.data) {
      setRequests(json.data as Request[]);
      setIvPilot(json.iv_pilot ?? null);
    }
    setLoading(false);
  }

  async function fulfillIVKit(request: Request) {
    if (takingOut || updating || !ivPilot || request.item_id !== IV_KIT_ID || request.requested_from !== "Pre-Op/PACU") return;
    setTakingOut(request.id);
    setIvRefillMessage("");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/restock-request", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: request.id, fulfill_iv_kit_box: true }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not fulfill this request.");
      const messages: Record<string,string> = {
        added: "Refill recorded. Replacement stock was added to your shared Order List for review.",
        already_in_draft: `Refill recorded. IV Start Kits: ${json.draft_qty || "review"} BX on your shared Order List.`,
        disabled: "Refill recorded. Auto-reorder is switched off.",
        review: "Refill recorded. Check open orders or order units before ordering.",
        already_requested: "Refill recorded. There's already an open order or request for IV Start Kits.",
        not_needed: "Refill recorded. No replacement box was needed.",
      };
      setIvRefillMessage(messages[json.draft_result] || "Refill recorded.");
      if (json.draft_result === "added" || json.draft_result === "already_in_draft") {
        void orderDraft.flush().catch(() => {});
      }
    } catch (error: unknown) {
      alert(error instanceof Error ? error.message : "Could not verify the refill. Refresh before trying again.");
    } finally {
      try { await loadRequests(); } finally { setTakingOut(null); }
    }
  }

  async function setStatus(id: string, status: string) {
    setUpdating(id);
    await fetch("/api/restock-request", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status, resolved_by: staffName }),
    });
    await loadRequests();
    setUpdating(null);
  }

  function setQuantity(request: Request, next: number) {
    const max = Math.max(1, Number(request.main_on_hand ?? 0));
    const safe = Math.min(max, Math.max(1, Math.trunc(Number(next) || 1)));
    setQuantities(current => ({ ...current, [request.id]: safe }));
  }

  async function takeOutInventory(request: Request) {
    const available = Number(request.main_on_hand ?? 0);
    const qty = quantities[request.id] ?? 1;

    if (!request.item_id) {
      alert("This request is not linked to an inventory item.");
      return;
    }
    if (available <= 0) {
      alert(`${request.item_name} is out of stock in Main Supply.`);
      return;
    }
    if (qty > available) {
      alert(`Only ${available} available in Main Supply.`);
      return;
    }
    if (!confirm(`Take ${qty} × ${request.item_name} out of Main Supply?\n\nInventory will go from ${available} to ${available - qty}.`)) {
      return;
    }

    setTakingOut(request.id);
    setTakeOutMessages(current => ({ ...current, [request.id]: "" }));

    try {
      const response = await fetch("/api/restock-request", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: request.id,
          take_out_inventory: true,
          qty,
          changed_by: staffName,
        }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Inventory could not be updated");

      setRequests(current => current.map(item => (
        item.item_id === request.item_id
          ? { ...item, main_on_hand: Number(json.main_on_hand) }
          : item
      )));
      setQuantities(current => ({ ...current, [request.id]: 1 }));
      setTakeOutMessages(current => ({
        ...current,
        [request.id]: `✅ Took out ${qty}. Main Supply now has ${json.main_on_hand}.`,
      }));
    } catch (error: unknown) {
      alert(`Inventory update failed: ${error instanceof Error ? error.message : "Unknown error"}`);
      await loadRequests();
    } finally {
      setTakingOut(null);
    }
  }

  function setOrderQuantity(requestId: string, next: number) {
    const safe = Math.min(1000000, Math.max(1, Math.trunc(Number(next) || 1)));
    setOrderQuantities(current => ({ ...current, [requestId]: safe }));
  }

  async function addToOrderList(request: Request) {
    if (!request.item_id) {
      alert("This request is not linked to an inventory item, so it cannot be added to the order list.");
      return;
    }
    if (orderDraft.items[request.item_id] !== undefined) {
      alert(`${request.item_name} is already on the shared order list.`);
      return;
    }
    const qty = orderQuantities[request.id] ?? 1;
    setAddingToOrderList(request.id);
    try {
      orderDraft.setItems(current => ({ ...current, [request.item_id]: qty }));
      orderDraft.setNotes(current => ({
        ...current,
        [request.item_id]: current[request.item_id] || `Added from restock request by ${request.requested_by} from ${request.requested_from}.`,
      }));
      await orderDraft.flush();
      alert(`✅ ${qty} × ${request.item_name} (Ref: ${request.reference_number || "Not set"}) was added to the shared order list.`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not add this item to the order list.");
    } finally {
      setAddingToOrderList(null);
    }
  }

  function formatTime(ts: string) {
    return new Date(ts).toLocaleString("en-US", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" });
  }

  const active = requests.filter(r => ["PENDING","SEEN","IN_ROUTE","DELAYED"].includes(r.status));
  const done = requests.filter(r => r.status === "RESTOCKED");
  const oos = requests.filter(r => r.status === "OUT_OF_STOCK");

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="root">
        <div className="header">
          <div className="header-top">
            <div className="header-title">🔄 Restock Requests</div>
            <button onClick={() => router.push("/")} className="back-btn">← Home</button>
          </div>
        </div>

        <div className="wrap">
          {ivPilot && <section aria-label="IV Start Kit reorder" className="req-card">
            <div className="req-name">Pre-Op IV Start Kit · Ref 01B1153A</div>
            {ivRefillMessage && <p className="takeout-msg" role="status">{ivRefillMessage}</p>}
            <p className="req-meta">Main Sterile Supply: {ivPilot.onHand} BX · Building: {ivPilot.buildingOnHand} BX · Reorder at {ivPilot.low} BX · Target {ivPilot.par} BX · 100 kits per box</p>
            <p className="takeout-msg">{orderDraft.items[IV_KIT_ID] !== undefined ? "Already in the shared order list."
              : !ivPilot.enabled ? "Auto-reorder is off."
              : ivPilot.suggested === null || ivPilot.onOrder === null ? "Review open order issues or units before reordering."
              : ivPilot.suggested > 0 ? `Suggested reorder: ${ivPilot.suggested} BX${ivPilot.onOrder > 0 ? ` · ${ivPilot.onOrder} BX already requested or on order` : ""}.`
              : ivPilot.onOrder > 0 ? `${ivPilot.onOrder} BX already on order. No additional order suggested.`
              : "No order suggested at this stock level."}</p>
          </section>}
          <div className="stats-row">
            <div className="stat">
              <div className="stat-val" style={{color:"#d8b4fe"}}>{active.length}</div>
              <div className="stat-lbl">Needs Action</div>
            </div>
            <div className="stat">
              <div className="stat-val" style={{color:"#6ee7b7"}}>{done.length}</div>
              <div className="stat-lbl">Restocked</div>
            </div>
            <div className="stat">
              <div className="stat-val" style={{color:"#fca5a5"}}>{oos.length}</div>
              <div className="stat-lbl">Out of Stock</div>
            </div>
          </div>

          {loading ? (
            [1,2,3].map(i => <div key={i} className="skel" style={{height:90,marginBottom:10}} />)
          ) : requests.length === 0 ? (
            <div className="empty">No restock requests yet.</div>
          ) : (
            <>
              {active.length > 0 && (
                <>
                  <div style={{fontSize:12,fontWeight:800,color:"#d8b4fe",textTransform:"uppercase",letterSpacing:0.5,marginBottom:10}}>Needs Action ({active.length})</div>
                  {active.map(r => (
                    <div key={r.id} className="req-card">
                      {r.status === "IN_ROUTE" && <span className="badge badge-route">🚚 IN ROUTE</span>}
                      {r.status === "DELAYED" && <span className="badge badge-delay">⏳ DELAYED</span>}
                      <div className="req-name">{r.item_name}</div>
                      <div className="req-ref">Reference #: {r.reference_number || "Not set"}</div>
                      <div className="req-meta">
                        Requested by {r.requested_by} from {r.requested_from}<br/>
                        {formatTime(r.created_at)}
                      </div>
                      <div className="takeout">
                        <div className="takeout-top">
                          <div className="takeout-label">Main Supply Inventory</div>
                          <div className="takeout-count"><strong>{r.main_on_hand ?? "—"}</strong> available</div>
                        </div>
                        {ivPilot && r.item_id === IV_KIT_ID && r.requested_from === "Pre-Op/PACU" ? (
                          <div className="takeout-controls">
                            <button type="button" className="btn btn-purple" disabled={Boolean(takingOut) || Boolean(updating) || Number(r.main_on_hand ?? 0) < 1}
                              onClick={() => void fulfillIVKit(r)}>
                              {takingOut === r.id ? "Updating…" : "Filled · 1 box (100 kits)"}
                            </button>
                            <span className="req-meta">Tap after handing over the box. This closes the request and adds a replacement to your Order List if needed.</span>
                          </div>
                        ) : <div className="takeout-controls">
                          <div className="qty-control">
                            <button
                              type="button"
                              className="qty-btn"
                              disabled={takingOut === r.id || (quantities[r.id] ?? 1) <= 1}
                              onClick={() => setQuantity(r, (quantities[r.id] ?? 1) - 1)}
                              aria-label={`Decrease quantity for ${r.item_name}`}
                            >−</button>
                            <input
                              className="qty-input"
                              type="number"
                              min={1}
                              max={Math.max(1, Number(r.main_on_hand ?? 0))}
                              value={quantities[r.id] ?? 1}
                              disabled={takingOut === r.id}
                              onChange={event => setQuantity(r, Number(event.target.value))}
                              aria-label={`Quantity to take out for ${r.item_name}`}
                            />
                            <button
                              type="button"
                              className="qty-btn"
                              disabled={takingOut === r.id || (quantities[r.id] ?? 1) >= Number(r.main_on_hand ?? 0)}
                              onClick={() => setQuantity(r, (quantities[r.id] ?? 1) + 1)}
                              aria-label={`Increase quantity for ${r.item_name}`}
                            >+</button>
                          </div>
                          <button
                            onClick={() => takeOutInventory(r)}
                            disabled={takingOut === r.id || updating === r.id || Number(r.main_on_hand ?? 0) <= 0}
                            className="btn btn-purple"
                          >{takingOut === r.id ? "Updating…" : "📦 Take Out Inventory"}</button>
                        </div>}
                        {takeOutMessages[r.id] && <div className="takeout-msg">{takeOutMessages[r.id]}</div>}
                      </div>
                      <div className="btn-row">
                        <div className="order-add">
                          <div>
                            <div className="order-qty-label">Quantity to order</div>
                            <div className="qty-control">
                              <button type="button" className="qty-btn" disabled={(orderQuantities[r.id] ?? 1) <= 1 || orderDraft.items[r.item_id] !== undefined} onClick={() => setOrderQuantity(r.id, (orderQuantities[r.id] ?? 1) - 1)}>−</button>
                              <input className="qty-input" type="number" min={1} max={1000000} inputMode="numeric" value={orderQuantities[r.id] ?? 1} disabled={orderDraft.items[r.item_id] !== undefined} onChange={event => setOrderQuantity(r.id, Number(event.target.value))} aria-label={`Quantity of ${r.item_name} to order`} />
                              <button type="button" className="qty-btn" disabled={orderDraft.items[r.item_id] !== undefined} onClick={() => setOrderQuantity(r.id, (orderQuantities[r.id] ?? 1) + 1)}>+</button>
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-order ${orderDraft.items[r.item_id] !== undefined ? "added" : ""}`}
                            disabled={!orderDraft.ready || orderDraft.syncing || addingToOrderList === r.id || orderDraft.items[r.item_id] !== undefined}
                            onClick={() => void addToOrderList(r)}
                          >
                            {addingToOrderList === r.id ? "Adding…" : orderDraft.items[r.item_id] !== undefined ? `✓ ${orderDraft.items[r.item_id]} On Order List` : `🛒 Add ${orderQuantities[r.id] ?? 1} to Order List`}
                          </button>
                        </div>
                        {r.status !== "IN_ROUTE" && (
                          <button onClick={() => setStatus(r.id, "IN_ROUTE")} disabled={updating===r.id} className="btn btn-blue">🚚 In Route</button>
                        )}
                        {r.status !== "DELAYED" && (
                          <button onClick={() => setStatus(r.id, "DELAYED")} disabled={updating===r.id} className="btn btn-orange">⏳ Delayed</button>
                        )}
                        <button onClick={() => setStatus(r.id, "RESTOCKED")} disabled={updating===r.id} className="btn btn-green">✅ Restocked</button>
                        <button onClick={() => setStatus(r.id, "OUT_OF_STOCK")} disabled={updating===r.id} className="btn btn-red">❌ Out of Stock</button>
                      </div>
                    </div>
                  ))}
                </>
              )}

              {oos.length > 0 && (
                <>
                  <div style={{fontSize:12,fontWeight:800,color:"#fca5a5",textTransform:"uppercase",letterSpacing:0.5,marginTop:20,marginBottom:10}}>Out of Stock ({oos.length})</div>
                  {oos.slice(0,10).map(r => (
                    <div key={r.id} className="req-card oos">
                      <div className="req-name">{r.item_name}</div>
                      <div className="req-ref">Reference #: {r.reference_number || "Not set"}</div>
                      <div className="req-meta">
                        Requested by {r.requested_by} · Marked out of stock by {r.resolved_by}<br/>
                        {r.resolved_at ? formatTime(r.resolved_at) : ""}
                      </div>
                      <div className="btn-row">
                        <div className="order-add">
                          <div>
                            <div className="order-qty-label">Quantity to order</div>
                            <div className="qty-control">
                              <button type="button" className="qty-btn" disabled={(orderQuantities[r.id] ?? 1) <= 1 || orderDraft.items[r.item_id] !== undefined} onClick={() => setOrderQuantity(r.id, (orderQuantities[r.id] ?? 1) - 1)}>−</button>
                              <input className="qty-input" type="number" min={1} max={1000000} inputMode="numeric" value={orderQuantities[r.id] ?? 1} disabled={orderDraft.items[r.item_id] !== undefined} onChange={event => setOrderQuantity(r.id, Number(event.target.value))} aria-label={`Quantity of ${r.item_name} to order`} />
                              <button type="button" className="qty-btn" disabled={orderDraft.items[r.item_id] !== undefined} onClick={() => setOrderQuantity(r.id, (orderQuantities[r.id] ?? 1) + 1)}>+</button>
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`btn btn-order ${orderDraft.items[r.item_id] !== undefined ? "added" : ""}`}
                            disabled={!orderDraft.ready || orderDraft.syncing || addingToOrderList === r.id || orderDraft.items[r.item_id] !== undefined}
                            onClick={() => void addToOrderList(r)}
                          >
                            {addingToOrderList === r.id ? "Adding…" : orderDraft.items[r.item_id] !== undefined ? `✓ ${orderDraft.items[r.item_id]} On Order List` : `🛒 Add ${orderQuantities[r.id] ?? 1} to Order List`}
                          </button>
                        </div>
                        <button onClick={() => setStatus(r.id, "RESTOCKED")} disabled={updating===r.id} className="btn btn-green">✅ Now Restocked</button>
                      </div>
                    </div>
                  ))}
                </>
              )}

              {done.length > 0 && (
                <>
                  <div style={{fontSize:12,fontWeight:800,color:"#64748b",textTransform:"uppercase",letterSpacing:0.5,marginTop:20,marginBottom:10}}>Completed ({done.length})</div>
                  {done.slice(0,20).map(r => (
                    <div key={r.id} className="req-card done">
                      <div className="req-name">{r.item_name}</div>
                      <div className="req-ref">Reference #: {r.reference_number || "Not set"}</div>
                      <div className="req-meta">
                        Requested by {r.requested_by} · Restocked by {r.resolved_by}<br/>
                        {r.resolved_at ? formatTime(r.resolved_at) : ""}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
