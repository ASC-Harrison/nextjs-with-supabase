"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { createClient } from "@supabase/supabase-js";
import { PENDING_ORDER_REMINDER_NOTE } from "@/lib/pending-order-reminder";
import { KAYA_UPDATE_TYPES, isKayaUpdateStatus, type KayaUpdateStatus } from "@/lib/kaya-order-update-types";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

type Order = {
  id: string;
  created_at: string;
  requested_by: string;
  item_name: string;
  reference_number: string | null;
  vendor: string | null;
  unit: string | null;
  qty_requested: number;
  purchase_pack_size?: number|null;
  qty_actual_ordered: number | null;
  qty_actual_received: number | null;
  requested_unit_price?: number | null;
  requested_price_basis?: string | null;
  ordered_unit_price?: number | null;
  invoice_unit_price?: number | null;
  requested_total?: number | null;
  ordered_total?: number | null;
  received_spend?: number;
  received_unpriced_qty?: number;
  received_estimated_qty?: number;
  status: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  received_at: string | null;
  received_by?: string | null;
  expected_delivery_date: string | null;
  item_id: string | null;
  notes: string | null;
  item_note?: string | null;
  po_number?: string | null;
  shipping_tracking_number?: string | null;
  order_details_updated_at?: string | null;
  order_details_updated_by?: string | null;
  follow_up_acknowledged_at?: string | null;
  follow_up_acknowledged_by?: string | null;
  issue_acknowledged_at?: string | null;
  issue_acknowledged_by?: string | null;
  last_follow_up_note?: string | null;
  last_follow_up_by?: string | null;
  last_follow_up_at?: string | null;
  last_follow_up_reminder_at?: string | null;
  last_follow_up_reminder_by?: string | null;
  follow_up_count?: number | null;
  issue_note?: string | null;
  issue_reported_by?: string | null;
  issue_reported_at?: string | null;
  issue_previous_status?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  cancellation_reason?: string | null;
  cancellation_email_status?: string | null;
  receipt_exception_type?: string | null;
  receipt_exception_note?: string | null;
  receipt_pickup_required?: boolean;
  receipt_exception_recorded_at?: string | null;
  receipt_exception_recorded_by?: string | null;
};

const deliveryStates = ["ORDERED", "BACKORDERED", "AWAITING"];
const remainingOnOrder=(o:Order)=>Math.max(0,(o.qty_actual_ordered??o.qty_requested)-(o.qty_actual_received??0));
const canReceiveIssue=(o:Order)=>!!o.item_id&&remainingOnOrder(o)>0&&deliveryStates.includes(o.status==="ISSUE"?(o.issue_previous_status||""):o.status);
const isPartialDelivery=(o:Order)=> (o.qty_actual_received??0)>0 && remainingOnOrder(o)>0 && (deliveryStates.includes(o.status)||(o.status==="ISSUE"&&deliveryStates.includes(o.issue_previous_status||"")));
const isOrderedDelivery=(o:Order)=>["ORDERED","AWAITING"].includes(o.status);
function hasOutstandingDelivery(order: Order) {
  return deliveryStates.includes(order.status) && (order.qty_actual_received ?? 0) < (order.qty_actual_ordered ?? order.qty_requested);
}
// A reminder to PLACE a pending order is fulfilled by placing that order.
function pendingReminderCompletedByOrdering(order: Order) {
  if (order.last_follow_up_note !== PENDING_ORDER_REMINDER_NOTE || !order.confirmed_at || !order.last_follow_up_at || order.status === "PENDING") return false;
  return Date.parse(order.confirmed_at) >= Date.parse(order.last_follow_up_at);
}
function hasSentDeliveryFollowUp(order: Order) {
  return hasOutstandingDelivery(order) && Boolean(order.last_follow_up_at && order.last_follow_up_note?.trim())
    && order.last_follow_up_note !== PENDING_ORDER_REMINDER_NOTE;
}
function waitingForFollowUpAcknowledgment(order: Order) {
  return hasSentDeliveryFollowUp(order) && !order.follow_up_acknowledged_at;
}

const RECEIPT_EXCEPTION_OPTIONS = [
  "Stocked at Baxter Main OR instead of delivered to ASC",
  "Delivered to the wrong location",
  "Wrong item received",
  "Wrong quantity received",
  "Item damaged",
  "Other receiving problem",
];

const CSS = `
  *,*::before,*::after{box-sizing:border-box;}
  body{margin:0;background:#0a0f1e;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',sans-serif;}
  .root{min-height:100vh;background:#0a0f1e;color:#f0f6ff;padding:0 16px 60px;}
  .wrap{max-width:700px;margin:0 auto;}
  .back-btn{display:inline-flex;align-items:center;gap:6px;background:#1e2d42;border:1px solid #1e3a5f;border-radius:10px;padding:8px 16px;font-size:13px;font-weight:600;color:#94a3b8;cursor:pointer;margin-top:16px;margin-bottom:8px;font-family:inherit;}
  .header{background:linear-gradient(135deg,#162032,#111827);border:1px solid #1e3a5f;border-radius:20px;padding:20px;margin-bottom:16px;position:relative;overflow:hidden;}
  .header::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;background:linear-gradient(90deg,#c8102e,#be123c,#10b981);}
  .header-title{font-size:22px;font-weight:900;color:#f0f6ff;letter-spacing:-0.8px;margin-bottom:2px;}
  .header-sub{font-size:12px;color:#64748b;}
  .stats-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;margin-bottom:16px;}
  .stat{background:#162032;border:1px solid #1e3a5f;border-radius:12px;padding:12px;text-align:center;color:inherit;font-family:inherit;width:100%;cursor:pointer;appearance:none;transition:border-color .15s,background .15s,transform .15s;}
  .stat:hover{border-color:#c8102e;background:#18253a;}
  .stat:active{transform:scale(.98);}
  .stat.active{border-color:#ef4444;background:rgba(157,34,53,.18);box-shadow:0 0 0 2px rgba(248,113,113,.18);}
  .stat:focus-visible{outline:3px solid rgba(248,113,113,.55);outline-offset:2px;}
  .stat-val{font-size:22px;font-weight:900;letter-spacing:-1px;}
  .stat-lbl{font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;margin-top:2px;}
  .controls{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;}
  .inp{border-radius:10px;border:1px solid #1e3a5f;background:#111827;color:#f0f6ff;padding:10px 14px;font-size:13px;font-family:inherit;outline:none;flex:1;min-width:180px;}
  .inp-sel{appearance:none;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center;padding-right:32px;flex:none;}
  .timeline{position:relative;padding-left:24px;}
  .timeline::before{content:'';position:absolute;left:8px;top:0;bottom:0;width:2px;background:#1e3a5f;}
  .tl-item{position:relative;margin-bottom:16px;}
  .tl-dot{position:absolute;left:-20px;top:14px;width:10px;height:10px;border-radius:50%;border:2px solid;}
  .tl-dot.PENDING{background:#162032;border-color:#f59e0b;}
  .tl-dot.ORDERED{background:#c8102e;border-color:#c8102e;}
  .tl-dot.AWAITING{background:#f59e0b;border-color:#fcd34d;}
  .tl-dot.BACKORDERED{background:#ef4444;border-color:#ef4444;}
  .tl-dot.RECEIVED{background:#10b981;border-color:#10b981;}
  .tl-dot.ISSUE{background:#f97316;border-color:#f97316;}
  .tl-dot.CANCELLED{background:#64748b;border-color:#94a3b8;}
  .tl-card{background:#162032;border:1px solid #1e3a5f;border-radius:14px;padding:14px;}
  .tl-card.RECEIVED{border-color:rgba(16,185,129,0.3);}
  .tl-card.AWAITING{border-color:rgba(245,158,11,.45);}
  .tl-card.BACKORDERED{border-color:rgba(239,68,68,0.3);}
  .tl-card.ISSUE{border-color:rgba(249,115,22,0.45);}
  .tl-card.CANCELLED{border-color:rgba(148,163,184,0.3);opacity:.82;}
  .tl-name{font-size:14px;font-weight:800;color:#f0f6ff;word-break:break-word;margin-bottom:4px;}
  .tl-ref{display:inline-flex;margin:0 0 7px;padding:4px 8px;border-radius:7px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.28);color:#fde68a;font-size:11px;font-weight:900;letter-spacing:.15px;}
  .tl-meta{font-size:11px;color:#64748b;line-height:1.6;}
  .badge{display:inline-flex;align-items:center;padding:2px 8px;border-radius:9999px;font-size:10px;font-weight:800;}
  .badge-pending{background:rgba(245,158,11,0.15);color:#fcd34d;border:1px solid rgba(245,158,11,0.3);}
  .badge-ordered{background:rgba(200,16,46,0.15);color:#fecaca;border:1px solid rgba(200,16,46,0.3);}
  .badge-backordered{background:rgba(239,68,68,0.15);color:#fca5a5;border:1px solid rgba(239,68,68,0.3);}
  .badge-received{background:rgba(16,185,129,0.15);color:#6ee7b7;border:1px solid rgba(16,185,129,0.3);}
  .badge-issue{background:rgba(249,115,22,0.15);color:#fdba74;border:1px solid rgba(249,115,22,0.35);}
  .badge-cancelled{background:rgba(100,116,139,0.18);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35);}
  .view-tabs{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:12px;}
  .view-tab{border:1px solid #1e3a5f;border-radius:11px;background:#111827;color:#94a3b8;padding:11px 12px;font:800 13px inherit;cursor:pointer;}
  .view-tab.active{background:#7f1d1d;border-color:#c8102e;color:#fff;}
  .view-tab.issue-active{background:#c2410c;border-color:#f97316;color:#fff;}
  .view-tab.note-active{background:#9a3412;border-color:#f97316;color:#fff;}
  .timeline-steps{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;}
  .step{font-size:10px;color:#64748b;display:flex;align-items:center;gap:4px;}
  .step.done{color:#6ee7b7;}
  .step.active{color:#f0f6ff;font-weight:700;}
  .empty{text-align:center;padding:48px;color:#334155;font-size:13px;}
  .loading{text-align:center;padding:40px;color:#64748b;}
  .count{font-size:11px;color:#334155;margin-bottom:8px;}
  .order-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;}
  .receive-btn,.received-only-btn{width:100%;border:0;border-radius:10px;color:#fff;padding:11px 14px;font:800 13px inherit;cursor:pointer;}
  .receive-btn{background:#9d2235;}
  .receive-btn:hover{background:#7f1d1d;}
  .received-only-btn{background:#10b981;}
  .received-only-btn:hover{background:#059669;}
  .ordered-btn{grid-column:1/-1;width:100%;border:0;border-radius:10px;background:#9d2235;color:#fff;padding:11px 14px;font:800 13px inherit;cursor:pointer;}
  .ordered-btn:hover{background:#7f1d1d;}
  .ordered-btn:disabled{opacity:.55;cursor:not-allowed;}
  .receive-btn:disabled,.received-only-btn:disabled{opacity:.55;cursor:not-allowed;}
  .followup-btn{grid-column:1/-1;width:100%;border:1px solid rgba(168,85,247,.3);border-radius:10px;background:rgba(168,85,247,.15);color:#d8b4fe;padding:10px 14px;font:800 12px inherit;cursor:pointer;}
  .followup-btn:disabled{opacity:.55;cursor:not-allowed;}
  .pending-reminder-panel{display:flex;align-items:center;justify-content:space-between;gap:12px;background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.35);border-radius:13px;padding:13px;margin-bottom:12px;}
  .pending-reminder-copy{font-size:12px;color:#fde68a;line-height:1.45;}
  .reminder-btn{flex:0 0 auto;border:1px solid rgba(245,158,11,.45);border-radius:10px;background:#b45309;color:#fff;padding:11px 14px;font:900 12px inherit;cursor:pointer;}
  .reminder-btn:hover{background:rgba(245,158,11,.24);}
  .reminder-btn:disabled{opacity:.55;cursor:not-allowed;}
  .issue-btn{grid-column:1/-1;width:100%;border:1px solid rgba(249,115,22,.35);border-radius:10px;background:rgba(249,115,22,.13);color:#fdba74;padding:10px 14px;font:800 12px inherit;cursor:pointer;}
  .cancel-order-btn{grid-column:1/-1;width:100%;border:1px solid rgba(239,68,68,.35);border-radius:10px;background:rgba(239,68,68,.12);color:#fca5a5;padding:10px 14px;font:800 12px inherit;cursor:pointer;}
  .cancel-order-btn:disabled{opacity:.55;cursor:not-allowed;}
  .resolve-issue-btn{grid-column:1/-1;width:100%;border:0;border-radius:10px;background:#9d2235;color:#fff;padding:11px 14px;font:800 13px inherit;cursor:pointer;}
  .issue-btn:disabled,.resolve-issue-btn:disabled{opacity:.55;cursor:not-allowed;}
  @media(max-width:560px){.pending-reminder-panel{align-items:stretch;flex-direction:column;}.reminder-btn{width:100%;}}
`;


type PurchaseSnapshot={purchase_unit:"EACH"|"BOX"|"CASE";each_per_package:number;packages_ordered:number;package_price:number;invoice_total:number|null};
const purchaseMoney=(n:number)=>n.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:4});
function PurchaseDetails({order}: {order:Order}){
 const [open,setOpen]=useState(false),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [saved,setSaved]=useState<PurchaseSnapshot|null>(null);
 const [unit,setUnit]=useState<PurchaseSnapshot["purchase_unit"]>("EACH"),[size,setSize]=useState(""),[qty,setQty]=useState(""),[price,setPrice]=useState(""),[invoice,setInvoice]=useState("");
 const table=()=>supabase.from("order_purchase_snapshots");
 async function show(){
  setOpen(true);if(loaded||busy)return;setBusy(true);setMessage("");
  try{
   const {data,error}=await table().select("purchase_unit,each_per_package,packages_ordered,package_price,invoice_total").eq("order_id",order.id).maybeSingle();
   if(error)throw error;
   setSaved(data as PurchaseSnapshot|null);setInvoice(data?.invoice_total==null?"":String(data.invoice_total));setLoaded(true);
  }catch{setMessage("Could not load purchasing details. Close and try again.");}finally{setBusy(false);}
 }
 async function save(e:React.FormEvent){
  e.preventDefault();if(!loaded||busy)return;
  const invoiceTotal=invoice.trim()===""?null:Number(invoice);
  if(invoiceTotal!==null&&(!Number.isFinite(invoiceTotal)||invoiceTotal<0||invoiceTotal>999999999999.99)){setMessage("Enter a valid invoice line total or leave it blank.");return;}
  if(!saved&&!window.confirm("Save this order's package and price as a permanent snapshot? This will not change inventory counts."))return;
  setBusy(true);setMessage("");
  try{
   const values={order_id:order.id,purchase_unit:unit,each_per_package:unit==="EACH"?1:Number(size),packages_ordered:Number(qty),package_price:Number(price),invoice_total:invoiceTotal};
   const query=saved?table().update({invoice_total:invoiceTotal}).eq("order_id",order.id):table().insert(values);
   const {data,error}=await query.select("purchase_unit,each_per_package,packages_ordered,package_price,invoice_total").single();
   if(error||!data)throw error??new Error("No purchase snapshot saved");
   setSaved(data as PurchaseSnapshot);setMessage("Purchasing details saved. Inventory counts were not changed.");
  }catch{setMessage("Could not save. Check your access and entered values. If a snapshot already exists, reload the page.");}finally{setBusy(false);}
 }
 return <div style={{marginTop:10}}>
  <button type="button" className="btn" onClick={()=>open?setOpen(false):void show()} aria-expanded={open}>{open?"Hide purchasing details":"Purchasing details"}</button>
  {open&&<div style={{marginTop:8,padding:12,border:"1px solid #334155",borderRadius:8}}>
   <p style={{fontSize:12}}>Financial record only. Does not order, receive, or adjust stock. Enter the packages on this PO line, not the inventory count.</p>
   {busy&&!loaded&&<p role="status">Loading purchasing details…</p>}
   {loaded&&<form onSubmit={save} style={{display:"grid",gap:8}}>
    {saved?<div>
     <strong>Ordered:</strong> {saved.packages_ordered} × {saved.purchase_unit.toLowerCase()} · {saved.each_per_package} each per package · {purchaseMoney(Number(saved.package_price))} per package<br/>
     <strong>Committed:</strong> {purchaseMoney(Number(saved.package_price)*saved.packages_ordered)} · {purchaseMoney(Number(saved.package_price)/saved.each_per_package)} per each<br/>
     <strong>Received on order:</strong> {order.qty_actual_received??0} {order.unit||"inventory units"}<br/>
     <strong>Invoiced:</strong> {saved.invoice_total==null?"Not recorded":purchaseMoney(Number(saved.invoice_total))}
    </div>:<>
     <label>Vendor selling unit<select className="inp" value={unit} onChange={e=>setUnit(e.target.value as PurchaseSnapshot["purchase_unit"])}><option value="EACH">Each</option><option value="BOX">Box</option><option value="CASE">Case</option></select></label>
     {unit!=="EACH"&&<label>Individual items per {unit.toLowerCase()}<input className="inp" type="number" required min="1" max="1000000" step="1" value={size} onChange={e=>setSize(e.target.value)}/></label>}
     <label>Packages ordered<input className="inp" type="number" required min="1" max="1000000" step="1" value={qty} onChange={e=>setQty(e.target.value)}/></label>
     <label>Price per {unit.toLowerCase()} (USD)<input className="inp" type="number" required min="0" max="10000000" step="0.0001" value={price} onChange={e=>setPrice(e.target.value)}/></label>
     {price!==""&&Number(qty)>0&&<span>Committed total: {purchaseMoney(Number(price)*Number(qty))}</span>}
    </>}
    <label>Invoice total for this line (USD, optional)<input className="inp" type="number" min="0" max="999999999999.99" step="0.01" value={invoice} onChange={e=>setInvoice(e.target.value)}/></label>
    <button type="submit" className="btn" disabled={busy}>{busy?"Saving…":saved?"Update invoice total":"Save purchase snapshot"}</button>
   </form>}
   {message&&<p role="status">{message}</p>}
  </div>}
 </div>;
}

type KayaUpdate = {
  id: number;
  order_id: string | null;
  kind: "ISSUE" | "FOLLOW_UP" | "UPDATE";
  update_status?: KayaUpdateStatus | null;
  item_name: string | null;
  reference_number: string | null;
  po_number: string | null;
  request_note: string | null;
  response_note: string;
  acknowledged_at: string;
  acknowledged_by: string;
};

type KayaOrder = Pick<Order,
  "id" | "status" | "vendor" | "unit" | "reference_number" | "po_number" |
  "shipping_tracking_number" | "created_at" | "confirmed_at" | "confirmed_by" |
  "expected_delivery_date" | "received_at" | "received_by" | "qty_requested" |
  "qty_actual_ordered" | "qty_actual_received" | "ordered_total" | "item_note" |
  "receipt_exception_type" | "receipt_exception_note" | "receipt_pickup_required"
>;

const centralDateTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short",
});
const calendarDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
function orderDetailTime(value: string | null) {
  return value ? centralDateTime.format(new Date(value)) + " CT" : "Not recorded";
}
function kayaOrderDetails(order: KayaOrder, update: KayaUpdate) {
  const unit = order.unit ? " " + order.unit : "";
  const quantity = (value: number | null) => value == null ? "Not recorded" : `${value}${unit}`;
  const received = order.qty_actual_received ?? (order.received_at || order.status === "RECEIVED" ? null : 0);
  const remaining = order.qty_actual_ordered == null || received == null || order.status === "CANCELLED"
    ? null : Math.max(0, order.qty_actual_ordered - received);
  const remainingLabel = order.status === "RECEIVED" ? "Unreceived balance (order closed)" : "Remaining";
  return [
    ["Order status", order.status === "AWAITING" ? "Awaiting delivery" : order.status.toLowerCase().replace(/^./, char => char.toUpperCase())],
    ["Vendor", order.vendor || "Not recorded"],
    ["Reference #", order.reference_number || update.reference_number || "Not recorded"],
    ["PO #", order.po_number || update.po_number || "Not recorded"],
    ["Shipping / tracking #", order.shipping_tracking_number || "Not recorded"],
    ["Requested", orderDetailTime(order.created_at)],
    ["Ordered", orderDetailTime(order.confirmed_at)],
    ["Expected delivery", order.expected_delivery_date ? calendarDate.format(new Date(order.expected_delivery_date.slice(0, 10) + "T00:00:00Z")) : "No date entered"],
    ["Last receipt recorded", order.received_at ? orderDetailTime(order.received_at) : "No receipt date recorded"],
    ["Qty requested", quantity(order.qty_requested)],
    ["Qty ordered", quantity(order.qty_actual_ordered)],
    ["Qty received", quantity(received)],
    [remainingLabel, order.status === "CANCELLED" ? "Not applicable" : quantity(remaining)],
    ...(order.confirmed_by ? [["Ordered by", order.confirmed_by]] : []),
    ...(order.received_by ? [["Received by", order.received_by]] : []),
    ...(order.ordered_total != null ? [["Ordered total", purchaseMoney(Number(order.ordered_total))]] : []),
    ...(order.item_note ? [["Item / package info", order.item_note]] : []),
    ...(order.receipt_exception_type ? [["Receiving issue", order.receipt_exception_type]] : []),
    ...(order.receipt_pickup_required ? [["Pickup required", "Yes"]] : []),
    ...(order.receipt_exception_note ? [["Receiving note", order.receipt_exception_note]] : []),
  ];
}

function kayaNoteLabel(update: KayaUpdate) {
  return update.kind === "UPDATE" ? (isKayaUpdateStatus(update.update_status) ? KAYA_UPDATE_TYPES[update.update_status] : "Order update") : update.kind === "ISSUE" ? "Issue response" : "Follow-up response";
}
const KAYA_NOTE_FIELDS = "id,order_id,kind,update_status,item_name,reference_number,po_number,request_note,response_note,acknowledged_at,acknowledged_by";
function KayaUpdates() {
  const [updates, setUpdates] = useState<KayaUpdate[]>([]);
  const [orderDetails, setOrderDetails] = useState<Map<string, KayaOrder>>(new Map());
  const [error, setError] = useState("");
  const [detailsError, setDetailsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    const refresh = () => setReload(n => n + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setDetailsError(false);
    async function load() {
      try {
        const result = await supabase.from("order_acknowledgment_notes")
          .select(KAYA_NOTE_FIELDS)
          .order("id", { ascending: false }).limit(limit);
        if (!active) return;
        if (result.error) throw result.error;
        const notes = (result.data ?? []) as KayaUpdate[];
        setUpdates(notes);
        const ids = [...new Set(notes.flatMap(note => note.order_id ? [note.order_id] : []))];
        const details = new Map<string, KayaOrder>();
        // Find the exact historical order, even if it is not in the main history page.
        for (let i = 0; i < ids.length; i += 40) {
          const batch = await supabase.from("order_requests").select(
            "id,status,vendor,unit,reference_number,po_number,shipping_tracking_number,created_at,confirmed_at,confirmed_by,expected_delivery_date,received_at,received_by,qty_requested,qty_actual_ordered,qty_actual_received,ordered_total,item_note,receipt_exception_type,receipt_exception_note,receipt_pickup_required"
          ).in("id", ids.slice(i, i + 40));
          if (!active) return;
          if (batch.error) {
            setDetailsError(true);
            continue;
          }
          for (const order of (batch.data ?? []) as KayaOrder[]) details.set(order.id, order);
        }
        if (active) setOrderDetails(details);
      } catch {
        if (active) setError("Could not load Kaya’s updates. Try refreshing.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reload, limit]);

  return <section aria-label="Kaya Updates" style={{ marginTop: 12 }}>
    <p>Kaya’s vendor, shipping, backorder and acknowledgment notes stay here after the order is closed.</p>
    <button type="button" className="back-btn" disabled={loading} onClick={() => setReload(n => n + 1)}>Refresh updates</button>
    {detailsError && !loading && <p role="alert">Some order details couldn’t be loaded. Try refreshing.</p>}
    {error ? <p role="alert">{error}</p> : loading ? <p role="status">Loading Kaya’s updates…</p> : updates.length === 0 ? <p>No Kaya updates yet.</p> : updates.map(update => {
      const order = update.order_id ? orderDetails.get(update.order_id) : undefined;
      return <article key={update.id} className="tl-card" style={{ marginTop: 10 }}>
        <strong>{kayaNoteLabel(update)} · {update.item_name || "Order item"}</strong>
        <p>{update.reference_number ? `REF ${update.reference_number} · ` : ""}{update.po_number ? `PO #${update.po_number} · ` : ""}{update.acknowledged_by} · {orderDetailTime(update.acknowledged_at)}</p>
        {update.request_note && <p><strong>Original request:</strong> {update.request_note}</p>}
        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}><strong>Kaya’s update:</strong> {update.response_note}</p>
        {order ? <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid #334155" }}>
          <strong>Order details</strong>
          <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))", gap: "8px 12px", marginTop: 8 }}>
            {kayaOrderDetails(order, update).map(([label, value]) => <div key={label}>
              <dt style={{ color: "#94a3b8", fontSize: 12 }}>{label}</dt>
              <dd style={{ margin: 0, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{value}</dd>
            </div>)}
          </dl>
        </div> : <p style={{ marginTop: 8, color: "#94a3b8" }}>Original order details are unavailable. Kaya’s note is still saved.</p>}
      </article>;
    })}
    {!loading && !error && updates.length === limit && <button type="button" className="back-btn" onClick={() => setLimit(n => n + 40)}>Show more updates</button>}
  </section>;
}

async function prepareShippingPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const photo = new Image();
    photo.src = url;
    await photo.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 2400 / Math.max(photo.naturalWidth, photo.naturalHeight));
    canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not prepare this photo.");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    for (const quality of [.9, .78, .64]) {
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= 3_500_000) return blob;
    }
    throw new Error("Photo is too large. Try a closer photo of the relevant section.");
  } finally { URL.revokeObjectURL(url); }
}

type ShippingPhoto = { name: string; created_at: string };

async function requestShippingPhoto(orderId: string, args: Record<string, string> = {}, body?: Blob, signal?: AbortSignal) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in to access shipping photos.");
  const headers: Record<string, string> = { Authorization: "Bearer " + data.session.access_token };
  if (body) headers["Content-Type"] = "image/jpeg";
  const query = new URLSearchParams({ order_id: orderId, ...args });
  const res = await fetch("/api/orders/issue-photos?" + query, { method: body ? "POST" : "GET", body, headers, cache: "no-store", signal });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Could not access shipping photos.");
  }
  return res;
}

function ShippingPhotoPreview({ orderId, photo }: { orderId: string; photo: ShippingPhoto }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    setUrl("");
    setError("");
    void (async () => {
      try {
        const response = await requestShippingPhoto(orderId, {photo: photo.name}, undefined, controller.signal);
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Photo unavailable.");
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [orderId, photo.name, retry]);

  return <figure style={{margin:"8px 0 12px"}}>
    <figcaption style={{fontSize:12,color:"#94a3b8",marginBottom:6}}>
      Attached {new Date(photo.created_at).toLocaleString("en-US",{timeZone:"America/Chicago"})}
    </figcaption>
    {url ? <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt="Attached shipping sheet. Tap to open full size." style={{display:"block",maxWidth:"100%",maxHeight:500,objectFit:"contain",borderRadius:6}} />
    </a> : error ? <div role="alert" style={{color:"#fca5a5"}}>{error} <button type="button" className="back-btn" onClick={()=>setRetry(n=>n+1)}>Retry photo</button></div> : <p role="status">Loading photo…</p>}
  </figure>;
}

function IssueShippingPhotos({ orderId, issueAt, canUpload, activeIssue }: { orderId: string; issueAt?: string | null; canUpload: boolean; activeIssue: boolean }) {
  const [open, setOpen] = useState(activeIssue);
  const [photos, setPhotos] = useState<ShippingPhoto[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [loadingPhotos, setLoadingPhotos] = useState(open);
  const [listError, setListError] = useState("");
  const [retryList, setRetryList] = useState(0);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!preview) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(preview);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  useEffect(() => {
    if (activeIssue) setOpen(true);
  }, [activeIssue]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoadingPhotos(true);
    setListError("");
    void (async () => {
      try {
        const response = await requestShippingPhoto(orderId, {}, undefined, controller.signal);
        const result = await response.json();
        if (!controller.signal.aborted) setPhotos(result.photos);
      } catch (err) {
        if (!controller.signal.aborted) setListError(err instanceof Error ? err.message : "Could not load shipping photos.");
      } finally {
        if (!controller.signal.aborted) setLoadingPhotos(false);
      }
    })();
    return () => controller.abort();
  }, [open, orderId, retryList]);

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await task(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not access shipping photos."); }
    finally { setBusy(false); }
  }

  const choose = (file?: File) => {
    if (!file) return;
    setMessage("");
    setPreview(null);
    void run(async () => {
      try { setPreview(await prepareShippingPhoto(file)); }
      catch { throw new Error("Could not read that photo. Try taking a new picture or choose a JPEG or PNG."); }
    });
  };

  return <section style={{marginTop:8}} aria-label="Shipping sheet photos">
    <button className="back-btn" type="button" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
      {open ? "Hide shipping photos" : canUpload ? "Shipping sheet photos" : "View shipping photos"}
    </button>
    {open && <div style={{marginTop:8}}>
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert" style={{color:"#fca5a5"}}>{error}</p>}
      {message && <p role="status" style={{color:"#6ee7b7"}}>{message}</p>}
      {loadingPhotos && <p role="status">Loading shipping photos…</p>}
      {listError && <div role="alert" style={{color:"#fca5a5"}}>{listError} <button type="button" className="back-btn" disabled={busy} onClick={()=>setRetryList(n=>n+1)}>Retry loading photos</button></div>}
      {!loadingPhotos && !listError && photos?.length === 0 && <p>No shipping photos attached.</p>}
      {photos?.map(photo => <ShippingPhotoPreview key={photo.name} orderId={orderId} photo={photo}/>)}
      {canUpload && issueAt && <>
        <p>Use a packing slip only. Make sure no patient names, labels or other patient information are visible.</p>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e=>{choose(e.target.files?.[0]);e.target.value="";}}/>
        <input ref={picker} type="file" accept="image/*" hidden onChange={e=>{choose(e.target.files?.[0]);e.target.value="";}}/>
        <button className="back-btn" type="button" disabled={busy || loadingPhotos} onClick={()=>camera.current?.click()}>Take photo</button>{" "}
        <button className="back-btn" type="button" disabled={busy || loadingPhotos} onClick={()=>picker.current?.click()}>Choose photo</button>
        {preview && <>
          {previewUrl && <img src={previewUrl} alt="Review the photo before attaching it" style={{display:"block",maxWidth:"100%",maxHeight:420,margin:"8px 0"}}/>}
          <button type="button" className="back-btn" disabled={busy || loadingPhotos} onClick={() => void run(async () => {
            const result = await (await requestShippingPhoto(orderId, {issue_at:issueAt}, preview)).json();
            setPhotos(prev => [result.photo, ...(prev ?? [])]);
            setPreview(null);
            setMessage("Photo attached to this order.");
          })}>Attach to this item</button>{" "}
          <button type="button" className="back-btn" disabled={busy} onClick={()=>setPreview(null)}>Cancel photo</button>
        </>}
      </>}
    </div>}
  </section>;
}

export default function OrderHistoryPage() {
  const router = useRouter();
  const [isKaya, setIsKaya] = useState<boolean | null>(null);
  const [isAndrea, setIsAndrea] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [orderView, setOrderView] = useState<"ALL" | "ORDERS" | "ISSUES" | "NOTES" | "LATE" | "PARTIAL" | "KAYA_UPDATES">("ORDERS");
  const [staffFilter, setStaffFilter] = useState("ALL");
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [followUpId, setFollowUpId] = useState<string | null>(null);
  const [followUpNote, setFollowUpNote] = useState("");
  const [followUpSending, setFollowUpSending] = useState(false);
  const [pendingReminderSending, setPendingReminderSending] = useState(false);
  const [followReminderSending, setFollowReminderSending] = useState(false);
  const [kayaNotes, setKayaNotes] = useState<KayaUpdate[]>([]);
  const [kayaNotesReload, setKayaNotesReload] = useState(0);
  const [kayaNotesError, setKayaNotesError] = useState("");
  const [kayaNoteOrder, setKayaNoteOrder] = useState<string|null>(null);
  const [kayaNoteType, setKayaNoteType] = useState<KayaUpdateStatus|"">("");
  const [kayaNoteText, setKayaNoteText] = useState("");
  const [kayaNoteSaving, setKayaNoteSaving] = useState(false);
  const [orderingOrder, setOrderingOrder] = useState<Order | null>(null);
  const [orderedQty, setOrderedQty] = useState("");
  const [orderedPrice, setOrderedPrice] = useState("");
  const [receivedOnlyPrice, setReceivedOnlyPrice] = useState("");
  const [receivingOrder, setReceivingOrder] = useState<Order | null>(null);
  const [receiveQty, setReceiveQty] = useState("");
  const [receivePrice, setReceivePrice] = useState("");
  const [receiveUnitsPerPackage, setReceiveUnitsPerPackage] = useState("1");
  const [receiveSaving, setReceiveSaving] = useState(false);
  const [receivedOnlyOrder, setReceivedOnlyOrder] = useState<Order | null>(null);
  const [receivedOnlyQty, setReceivedOnlyQty] = useState("");
  const [receivedOnlySaving, setReceivedOnlySaving] = useState(false);
  const [receiptHadProblem, setReceiptHadProblem] = useState(false);
  const [receiptProblemType, setReceiptProblemType] = useState("");
  const [receiptPickupRequired, setReceiptPickupRequired] = useState(false);
  const [receiptProblemNote, setReceiptProblemNote] = useState("");
  const [editingReceiptOrder, setEditingReceiptOrder] = useState<Order | null>(null);
  const [receiptNoteSaving, setReceiptNoteSaving] = useState(false);
  const [issueOrder, setIssueOrder] = useState<Order | null>(null);
  const [issueNote, setIssueNote] = useState("");
  const [issueQty,setIssueQty]=useState("");
  const [issueAddInventory,setIssueAddInventory]=useState(true);
  const [issueSaving, setIssueSaving] = useState(false);
  const [detailsOrder, setDetailsOrder] = useState<Order | null>(null);
  const [poNumber, setPoNumber] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [detailsSaving, setDetailsSaving] = useState(false);
  const [acknowledgementSaving, setAcknowledgementSaving] = useState<string | null>(null);
  const [pendingPriceInputs, setPendingPriceInputs] = useState<Record<string,string>>({});
  const [pendingPriceSavingId, setPendingPriceSavingId] = useState<string | null>(null);

  const notesByOrder = useMemo(() => {
    const map = new Map<string,KayaUpdate[]>();
    for (const note of kayaNotes) if(note.order_id) {
      const list=map.get(note.order_id)||[];list.push(note);map.set(note.order_id,list);
    }
    return map;
  },[kayaNotes]);
  useEffect(()=>{
    if(isKaya===null||isAndrea)return;
    let active=true;let running=false;
    const load=async()=>{
      if(running)return;running=true;
      try{
        const notes:KayaUpdate[]=[];
        let beforeId:number|null=null;
        for(;;){
          const base=supabase.from("order_acknowledgment_notes").select(KAYA_NOTE_FIELDS).order("id",{ascending:false}).limit(500);
          const result=await (beforeId===null?base:base.lt("id",beforeId));
          if(result.error)throw result.error;
          const batch=(result.data??[]) as KayaUpdate[];
          notes.push(...batch);
          if(!active)return;
          if(batch.length<500)break;
          beforeId=batch[batch.length-1].id;
        }
        if(active){setKayaNotes(notes);setKayaNotesError("");}
      }catch{if(active)setKayaNotesError("Could not refresh Kaya’s notes. Try reopening this page.");}
      finally{running=false;}
    };
    void load();const timer=setInterval(load,30000);window.addEventListener("focus",load);
    return()=>{active=false;clearInterval(timer);window.removeEventListener("focus",load);};
  },[isKaya,isAndrea,kayaNotesReload]);
  const historyVersion = useRef(0);
  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const loadHistory = () => {
      const version = ++historyVersion.current;
      supabase
        .from("order_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500)
        .then(async ({ data, error }) => {
          if (version !== historyVersion.current) return;
          if (error) { setLoading(false); return; }
          const rows=new Map<string,Order>((data as Order[] ?? []).map(row=>[row.id,row] as const));
          for(let offset=0;;offset+=500){
            const page=await supabase.from("order_requests").select("*").in("status",[...deliveryStates,"ISSUE"]).order("id").range(offset,offset+499);
            if(version!==historyVersion.current)return;
            if(page.error){setLoading(false);return;}
            for(const row of page.data as Order[])rows.set(row.id,row);
            if(page.data.length<500)break;
          }
          setOrders([...rows.values()].sort((a,b)=>b.created_at.localeCompare(a.created_at)));
          setLoading(false);
        });
    };
    const refreshSoon = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(loadHistory, 250);
    };
    void supabase.auth.getSession().then(({data})=>{
      const email=data.session?.user.email?.toLowerCase()||"";
      setIsKaya(email==="kayalivhuebner@gmail.com");
      const isAndreaAccount=email==="andrea.burris88@icloud.com";
      setIsAndrea(isAndreaAccount);
      if(isAndreaAccount){setOrderView("ORDERS");setStatusFilter("PENDING");}
    });
    loadHistory();
    const channel = supabase
      .channel("order-history-live-sync")
      .on("postgres_changes", { event:"*", schema:"public", table:"order_requests" }, refreshSoon)
      .subscribe();
    const onFocus = () => loadHistory();
    const onVisibility = () => { if (document.visibilityState === "visible") loadHistory(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      ++historyVersion.current;
      if (refreshTimer) clearTimeout(refreshTimer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      void supabase.removeChannel(channel);
    };
  }, []);

  const staffList = useMemo(() => {
    const set = new Set(orders.map(o => o.requested_by));
    return Array.from(set).sort();
  }, [orders]);

  const followUpOrders = useMemo(() => {
    return orders
      .filter(hasSentDeliveryFollowUp)
      .sort((a, b) => Number(waitingForFollowUpAcknowledgment(b)) - Number(waitingForFollowUpAcknowledgment(a))
        || (Date.parse(b.last_follow_up_at!) || 0) - (Date.parse(a.last_follow_up_at!) || 0));
  }, [orders]);

  const filtered = useMemo(() => {
    const activeStatuses = ["PENDING", "ORDERED", "BACKORDERED", "AWAITING"];
    let list = orderView === "PARTIAL" ? orders.filter(isPartialDelivery) : orderView === "LATE" ? followUpOrders : statusFilter !== "ALL"
      ? orders.filter(o => statusFilter==="ORDERED"?isOrderedDelivery(o):o.status === statusFilter)
      : orderView === "ALL"
        ? orders
        : orderView === "ISSUES"
          ? orders.filter(o => o.status === "ISSUE")
          : orderView === "NOTES"
            ? orders.filter(o => Boolean(o.notes?.trim() || o.item_note?.trim()) && !["RECEIVED","CANCELLED"].includes(o.status))
            : orders.filter(o => activeStatuses.includes(o.status));
    if (staffFilter !== "ALL") list = list.filter(o => o.requested_by === staffFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(o =>
        (o.item_name || "").toLowerCase().includes(q) ||
        (o.vendor || "").toLowerCase().includes(q) ||
        (o.reference_number || "").toLowerCase().includes(q) ||
        (o.requested_by || "").toLowerCase().includes(q) ||
        (o.notes || "").toLowerCase().includes(q) ||
        (o.po_number || "").toLowerCase().includes(q) ||
        (o.shipping_tracking_number || "").toLowerCase().includes(q) ||
        (o.item_note || "").toLowerCase().includes(q) ||
        (o.receipt_exception_type || "").toLowerCase().includes(q) ||
        (o.receipt_exception_note || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [orders, orderView, statusFilter, staffFilter, search, followUpOrders]);

  const totalOrders = orders.length;
  const totalReceived = orders.filter(o => o.status === "RECEIVED").length;
  const totalPending = orders.filter(o => o.status === "PENDING").length;
  const totalOrdered = orders.filter(isOrderedDelivery).length;
  const totalPartial = orders.filter(isPartialDelivery).length;
  const totalBackordered = orders.filter(o => o.status === "BACKORDERED").length;
  const totalCancelled = orders.filter(o => o.status === "CANCELLED").length;
  const totalIssues = orders.filter(o => o.status === "ISSUE").length;
  const totalActiveOrders = orders.filter(o => ["PENDING", "ORDERED", "BACKORDERED", "AWAITING"].includes(o.status)).length;
  const totalActiveNotes = orders.filter(o => Boolean(o.notes?.trim() || o.item_note?.trim()) && !["RECEIVED","CANCELLED"].includes(o.status)).length;

  function formatDate(ts: string) {
    return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  function formatTime(ts: string) {
    return new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function getBadgeClass(status: string) {
    if (status === "PENDING") return "badge badge-pending";
    if (status === "ORDERED") return "badge badge-ordered";
    if (status === "AWAITING") return "badge badge-pending";
    if (status === "BACKORDERED") return "badge badge-backordered";
    if (status === "ISSUE") return "badge badge-issue";
    if (status === "CANCELLED") return "badge badge-cancelled";
    return "badge badge-received";
  }

  function clearReceiptProblem() {
    setReceiptHadProblem(false);
    setReceiptProblemType("");
    setReceiptPickupRequired(false);
    setReceiptProblemNote("");
  }

  function loadReceiptProblem(order: Order) {
    const hasProblem = Boolean(order.receipt_exception_type);
    setReceiptHadProblem(hasProblem);
    setReceiptProblemType(order.receipt_exception_type || "");
    setReceiptPickupRequired(Boolean(order.receipt_pickup_required));
    setReceiptProblemNote(order.receipt_exception_note || "");
  }

  function validateReceiptProblem() {
    if (receiptHadProblem && !receiptProblemType) {
      alert("Choose what went wrong with this delivery.");
      return false;
    }
    return true;
  }

  function receiptProblemUpdate(staff: string, recordedAt: string) {
    return {
      receipt_exception_type: receiptHadProblem ? receiptProblemType : null,
      receipt_exception_note: receiptHadProblem ? receiptProblemNote.trim() || null : null,
      receipt_pickup_required: receiptHadProblem && receiptPickupRequired,
      receipt_exception_recorded_at: receiptHadProblem ? recordedAt : null,
      receipt_exception_recorded_by: receiptHadProblem ? staff : null,
    };
  }

  function openAddToInventory(order: Order) {
    const orderedQty = order.qty_actual_ordered || order.qty_requested;
    const alreadyReceived = order.qty_actual_received || 0;
    setReceiveQty(String(Math.max(orderedQty - alreadyReceived, 1)));
    setReceivePrice("");
    setReceiveUnitsPerPackage(String(order.purchase_pack_size||1));
    clearReceiptProblem();
    setReceivingOrder(order);
  }

  async function addReceivedInventory() {
    if (!receivingOrder || receiveSaving) return;
    const qty = Number(receiveQty);
    const packagePrice = receivePrice.trim() ? Number(receivePrice) : null;
    const packageQty = Number(receiveUnitsPerPackage || "1");
    if (!Number.isInteger(qty) || qty <= 0) {
      alert("Enter a valid whole-number quantity received.");
      return;
    }
    if (packagePrice !== null && (!Number.isFinite(packagePrice) || packagePrice < 0)) {
      alert("Enter a valid invoice price.");
      return;
    }
    if (!Number.isInteger(packageQty) || packageQty < 1) {
      alert("Units in the package must be at least 1.");
      return;
    }
    if (!validateReceiptProblem()) return;
    const remaining=remainingOnOrder(receivingOrder);
    if(qty>remaining){alert(`Only ${remaining} ${receivingOrder.unit||"units"} remain on this order. Verify the shipment.`);return;}
    const complete=qty===remaining;
    if (!confirm(`Add ${qty} of "${receivingOrder.item_name}" to Main Sterile Supply? ${complete?"This completes the order.":`${remaining-qty} ${receivingOrder.unit||"units"} will remain outstanding.`}`)) return;

    setReceiveSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const staff = session?.user?.user_metadata?.full_name || session?.user?.email || "Administrator";
      const {data:current,error:currentError}=await supabase.from("order_requests").select("*").eq("id",receivingOrder.id).single();
      if(currentError||!current||current.status!==receivingOrder.status||remainingOnOrder(current as Order)!==remaining)throw new Error("Order changed since opening this form. Close and reopen it before receiving.");
      const { data, error } = await supabase.rpc("receive_order_with_pricing_and_exception", {
        p_order_id: receivingOrder.id,
        p_qty: qty,
        p_complete: complete,
        p_staff: staff,
        p_partial_note: complete?null:"Partial delivery; outstanding quantity remains open.",
        p_package_price: packagePrice,
        p_units_per_package: packagePrice === null ? null : packageQty,
        p_vendor: packagePrice === null ? null : receivingOrder.vendor || null,
        p_price_source: packagePrice === null ? null : "Invoice",
        p_receipt_exception_type: receiptHadProblem ? receiptProblemType : null,
        p_receipt_exception_note: receiptHadProblem ? receiptProblemNote.trim() || null : null,
        p_receipt_pickup_required: receiptHadProblem && receiptPickupRequired,
      });
      if (error) throw error;
      const result = data as { status: Order["status"]; total_received: number; inventory_on_hand: number; package_price: number | null; unit_cost: number | null; };
      const receivedAt = new Date().toISOString();
      const { data: pricedOrder } = await supabase.from("order_requests").select("*").eq("id",receivingOrder.id).single();
      const receiptUpdate = receiptProblemUpdate(staff, receivedAt);
      ++historyVersion.current;
      setOrders(prev => prev.map(row => row.id === receivingOrder.id ? {
        ...row,
        ...pricedOrder,
        status: result.status,
        qty_actual_received: result.total_received,
        received_at: result.status==="RECEIVED"?receivedAt:null,
        received_by: staff,
        ...receiptUpdate,
      } : row));
      const previousOnHand = result.inventory_on_hand - qty;
      setReceivingOrder(null);
      alert(`Inventory updated: ${previousOnHand} previously on hand + ${qty} received = ${result.inventory_on_hand} now in Main Sterile Supply.${result.status==="AWAITING"?" Remaining quantity stays in Partial Deliveries.":""}`);
    } catch (error) {
      alert(`Could not receive this order: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setReceiveSaving(false);
    }
  }

  function openReceivedOnly(order: Order) {
    const orderedQty = order.qty_actual_ordered || order.qty_requested;
    const alreadyReceived = order.qty_actual_received || 0;
    setReceivedOnlyQty(String(Math.max(orderedQty - alreadyReceived, 1)));
    setReceivedOnlyPrice("");
    clearReceiptProblem();
    setReceivedOnlyOrder(order);
  }


  async function savePendingItemPrice(order: Order) {
    if (pendingPriceSavingId) return;
    const raw=pendingPriceInputs[order.id] ?? (order.ordered_unit_price != null ? String(order.ordered_unit_price) : order.requested_unit_price != null ? String(order.requested_unit_price) : "");
    const price=Number(raw);
    if (!Number.isFinite(price) || price<=0 || price>10000000) {
      alert("Enter a positive price per ordered count unit.");
      return;
    }
    setPendingPriceSavingId(order.id);
    try {
      const {data:{session}}=await supabase.auth.getSession();
      if(!session)throw new Error("Please sign in again.");
      const response=await fetch("/api/orders/pending-price",{
        method:"POST",
        headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},
        body:JSON.stringify({order_id:order.id,price}),
      });
      const json=await response.json();
      if(!response.ok||!json.ok)throw new Error(json.error||"Could not save the item price");
      ++historyVersion.current;
      setOrders(prev=>prev.map(row=>row.id===order.id?{...row,...json.order}:row));
      setPendingPriceInputs(prev=>({...prev,[order.id]:String(json.order.ordered_unit_price)}));
      alert("Item price saved. It will automatically fill in when this order is marked Ordered.");
    } catch(error) {
      alert(error instanceof Error?error.message:"Could not save the item price");
    } finally {
      setPendingPriceSavingId(null);
    }
  }

  function openMarkOrdered(order: Order) {
    if (updatingOrderId) return;
    const orderingInfo = [
      order.item_note ? `Item / Box Information: ${order.item_note}` : "",
      order.notes ? `Order Note: ${order.notes}` : "",
    ].filter(Boolean).join("\n\n");
    if (orderingInfo && !confirm(`Please confirm you read all ordering information before marking the item ordered:\n\n${orderingInfo}`)) return;

    setOrderedQty(String((order.qty_actual_ordered || order.qty_requested)/(order.purchase_pack_size||1)));
    setOrderedPrice(order.ordered_unit_price != null ? String(order.ordered_unit_price*(order.purchase_pack_size||1)) : order.requested_unit_price != null ? String(order.requested_unit_price*(order.purchase_pack_size||1)) : "");
    setOrderingOrder(order);
  }

  async function markOrdered() {
    if (!orderingOrder || updatingOrderId) return;
    const order = orderingOrder;
    const qty = Number(orderedQty);
    const price = orderedPrice.trim() ? Number(orderedPrice) : null;
    if (price !== null && (!Number.isFinite(price) || price <= 0 || price > 10000000)) {
      alert("Enter a positive price per ordered quantity unit, or leave blank if unknown.");
      return;
    }
    if (!Number.isInteger(qty) || qty < 1) {
      alert("Enter the whole-number amount actually ordered.");
      return;
    }

    setUpdatingOrderId(order.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response=await fetch("/api/orders/mark-ordered",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({order_id:order.id,qty_actual_ordered:qty*(order.purchase_pack_size||1),ordered_unit_price:price===null?null:price/(order.purchase_pack_size||1)})});
      const json=await response.json();
      if(!response.ok||!json.ok)throw new Error(json.error||"Could not mark this order as ordered");
      const savedOrder=json.order as Order;

      ++historyVersion.current;
      setOrders(prev => prev.map(row =>
        row.id === order.id
          ? { ...row, ...savedOrder }
          : row
      ));
      setOrderingOrder(null);
    } catch (error) {
      alert(`Could not mark this order as ordered: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setUpdatingOrderId(null);
    }
  }

  async function cancelPendingOrder(order: Order) {
    if (updatingOrderId) return;
    if (!confirm(`Cancel "${order.item_name}"?\n\nIt will be removed from Pending, and Kaya will receive an email saying: Order canceled — please disregard.\n\nThis will not change inventory.`)) return;

    setUpdatingOrderId(order.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/orders/cancel", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
        body:JSON.stringify({ order_id:order.id }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not cancel this order");

      ++historyVersion.current;
      setOrders(prev => prev.map(row => row.id === order.id ? {
        ...row,
        status:"CANCELLED",
        cancelled_at:json.order.cancelled_at,
        cancelled_by:json.order.cancelled_by,
        cancellation_reason:json.order.cancellation_reason,
        cancellation_email_status:json.email_sent ? "SENT" : "FAILED",
      } : row));

      if (json.email_sent) {
        alert("Order canceled and Kaya was emailed. The item was not changed in inventory.");
      } else {
        alert(`Order canceled, but the email could not be delivered. A copy was saved in Kaya Messages. ${json.warning || ""}`);
      }
    } catch (error) {
      alert(`Could not cancel this order: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setUpdatingOrderId(null);
    }
  }

  async function saveReceivedOnly() {
    if (!receivedOnlyOrder || receivedOnlySaving) return;
    const qtyThisDelivery = Number(receivedOnlyQty);
    const invoicePrice = receivedOnlyPrice.trim() ? Number(receivedOnlyPrice) : null;
    if (invoicePrice !== null && (!Number.isFinite(invoicePrice) || invoicePrice <= 0 || invoicePrice > 10000000)) {
      alert("Enter a positive invoice price per received count unit, or leave blank if unknown.");
      return;
    }
    if (!Number.isInteger(qtyThisDelivery) || qtyThisDelivery <= 0) {
      alert("Enter a valid whole-number amount received.");
      return;
    }
    if (!validateReceiptProblem()) return;
    const alreadyReceived = receivedOnlyOrder.qty_actual_received || 0;
    const totalReceived = alreadyReceived + qtyThisDelivery;
    const remaining=remainingOnOrder(receivedOnlyOrder);
    if(qtyThisDelivery>remaining){alert(`Only ${remaining} ${receivedOnlyOrder.unit||"units"} remain on this order.`);return;}
    const complete=qtyThisDelivery===remaining;
    const nextStatus=complete?"RECEIVED":"AWAITING";
    if (!confirm(`Record ${qtyThisDelivery} of "${receivedOnlyOrder.item_name}" as received on the order only?

This does NOT add ${qtyThisDelivery} to the inventory count. Use “Add to Inventory & Receive” if the on-hand number should increase.`)) return;

    setReceivedOnlySaving(true);
    const receivedAt = new Date().toISOString();
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const staff = session?.user?.user_metadata?.full_name || session?.user?.email || "Administrator";
      const receiptUpdate = receiptProblemUpdate(staff, receivedAt);
      const receiptQuery = supabase
        .from("order_requests")
        .update({
          status: nextStatus,
          qty_actual_received: totalReceived,
          invoice_unit_price: invoicePrice,
          received_at: complete?receivedAt:null,
          partial_note: complete?null:"Partial delivery recorded without inventory change; outstanding quantity remains open.",
          received_by: staff,
          ...receiptUpdate,
        })
        .eq("id", receivedOnlyOrder.id).eq("status",receivedOnlyOrder.status);
      const sameQty=receivedOnlyOrder.qty_actual_received==null?receiptQuery.is("qty_actual_received",null):receiptQuery.eq("qty_actual_received",receivedOnlyOrder.qty_actual_received);
      const sameOrdered=receivedOnlyOrder.qty_actual_ordered==null?sameQty.is("qty_actual_ordered",null):sameQty.eq("qty_actual_ordered",receivedOnlyOrder.qty_actual_ordered);
      const {data:saved,error}=await sameOrdered.eq("qty_requested",receivedOnlyOrder.qty_requested).select("*").single();

      if (error) throw error;
      if (!saved || saved.status !== nextStatus || Number(saved.qty_actual_received) !== totalReceived) {
        throw new Error("The saved receipt could not be verified.");
      }

      ++historyVersion.current;
      setOrders(prev => prev.map(row =>
        row.id === receivedOnlyOrder.id
          ? {
              ...row,
              ...saved,
              status: saved.status,
              qty_actual_received: Number(saved.qty_actual_received),
              received_at: saved.received_at,
              received_by: saved.received_by,
              receipt_exception_type: saved.receipt_exception_type,
              receipt_exception_note: saved.receipt_exception_note,
              receipt_pickup_required: saved.receipt_pickup_required,
              receipt_exception_recorded_at: saved.receipt_exception_recorded_at,
              receipt_exception_recorded_by: saved.receipt_exception_recorded_by,
            }
          : row
      ));
      setReceivedOnlyOrder(null);
      alert(`✅ Order receipt verified: ${qtyThisDelivery} received this delivery. Inventory on-hand was not changed.${complete?"":` ${remaining-qtyThisDelivery} ${receivedOnlyOrder.unit||"units"} remain in Partial Deliveries.`}`);
    } catch (error) {
      alert(`Could not mark this order received: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setReceivedOnlySaving(false);
    }
  }

  async function saveReceiptProblem() {
    if (!editingReceiptOrder || receiptNoteSaving) return;
    if (!validateReceiptProblem()) return;

    setReceiptNoteSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const staff = session?.user?.user_metadata?.full_name || session?.user?.email || "Administrator";
      const recordedAt = new Date().toISOString();
      const update = receiptProblemUpdate(staff, recordedAt);
      const { data: saved, error } = await supabase
        .from("order_requests")
        .update(update)
        .eq("id", editingReceiptOrder.id)
        .eq("status", "RECEIVED")
        .select("id,receipt_exception_type,receipt_exception_note,receipt_pickup_required,receipt_exception_recorded_at,receipt_exception_recorded_by")
        .single();

      if (error) throw error;
      ++historyVersion.current;
      setOrders(prev => prev.map(row => row.id === editingReceiptOrder.id ? { ...row, ...saved } : row));
      setEditingReceiptOrder(null);
      alert(receiptHadProblem ? "Receiving problem saved with this order." : "Receiving problem removed from this order.");
    } catch (error) {
      alert(`Could not save the receiving record: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setReceiptNoteSaving(false);
    }
  }


  function openOrderDetails(order: Order) {
    setDetailsOrder(order);
    setPoNumber(order.po_number || "");
    setTrackingNumber(order.shipping_tracking_number || "");
  }

  async function saveOrderDetails() {
    if (!detailsOrder || detailsSaving) return;
    setDetailsSaving(true);
    try {
      const { data:{ session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/orders/details", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
        body:JSON.stringify({ order_id:detailsOrder.id, po_number:poNumber, shipping_tracking_number:trackingNumber }),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not save the order numbers");
      ++historyVersion.current;
      setOrders(prev=>prev.map(order=>order.id===detailsOrder.id ? {...order,...json.order} : order));
      setDetailsOrder(null);
      alert("PO and shipping information saved with this order.");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not save the order numbers");
    } finally {
      setDetailsSaving(false);
    }
  }

  async function acknowledgeOrder(order: Order, kind: "FOLLOW_UP" | "ISSUE", clearDuplicate = false) {
    const key=`${order.id}:${kind}`;
    if (acknowledgementSaving) return;
    if (clearDuplicate && (!isKaya || kind !== "FOLLOW_UP" || !waitingForFollowUpAcknowledgment(order))) return;
    if (clearDuplicate && !window.confirm("Clear this duplicate follow-up? Your earlier update and the order will stay as they are.")) return;
    const note = clearDuplicate ? undefined : window.prompt("What’s going on? Enter an update before acknowledging. Do not include patient information.")?.trim();
    if (!clearDuplicate && !note) return;
    if (note && note.length > 1500) { alert("Keep the update to 1,500 characters or fewer."); return; }
    setAcknowledgementSaving(key);
    try {
      const { data:{ session } }=await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response=await fetch("/api/orders/acknowledge", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
        body:JSON.stringify({ order_id:order.id, kind, note, clear_duplicate:clearDuplicate, request_at:kind==="ISSUE"?order.issue_reported_at:order.last_follow_up_at }),
      });
      const json=await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not save acknowledgment");
      ++historyVersion.current;
      setOrders(prev => prev.map(row =>
        row.id === order.id && (kind === "ISSUE" ? row.issue_reported_at === order.issue_reported_at : row.last_follow_up_at === order.last_follow_up_at)
          ? { ...row, ...json.order } : row
      ));
      setKayaNotesReload(n=>n+1);
      alert(clearDuplicate ? "Duplicate follow-up cleared. Your earlier update is still in Kaya Updates." : "Acknowledged. Your note was saved to Kaya Updates.");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not save acknowledgment");
    } finally {
      setAcknowledgementSaving(null);
    }
  }

  function openIssue(order:Order){setIssueOrder(order);setIssueNote(order.status==="ISSUE"?order.issue_note||"":"");setIssueQty("");setIssueAddInventory(true);}

  async function markAsIssue() {
    if (!issueOrder || issueSaving) return;
    const note = issueNote.trim();
    if (!note && issueOrder.status!=="ISSUE") return alert("Please describe the issue first.");
    const qty=issueQty.trim()?Number(issueQty):0;
    if(!Number.isInteger(qty)||qty<0||qty>remainingOnOrder(issueOrder)||(!canReceiveIssue(issueOrder)&&qty>0))return alert("Enter a quantity no greater than the outstanding order.");
    if(issueOrder.status==="ISSUE"&&qty<=0)return alert("Enter the amount actually received.");
    if(qty>0&&!confirm("Record "+qty+" "+(issueOrder.unit||"units")+" received this delivery? "+(issueAddInventory?"This also adds that quantity to Main Sterile Supply.":"Inventory will remain unchanged.")+" The issue stays open."))return;
    setIssueSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/orders/issue", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
        body:JSON.stringify(qty>0?{action:"receive_issue_quantity",order_id:issueOrder.id,note,qty,expected_received:issueOrder.qty_actual_received??0,expected_ordered:issueOrder.qty_actual_ordered??issueOrder.qty_requested,add_inventory:issueAddInventory}:{order_id:issueOrder.id,note}),
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not move this order to Issues");
      const saved = json.order as Order;
      ++historyVersion.current;
      setOrders(prev => prev.map(row => row.id === issueOrder.id ? { ...row, ...saved } : row));
      setIssueOrder(null);
      setIssueNote("");
      setOrderView("ISSUES");
      alert(qty>0?`Recorded ${qty} ${issueOrder.unit||"units"} received. ${json.remaining} remaining. ${issueAddInventory?"Inventory updated.":"Inventory unchanged."} Issue stays open. ${json.email_sent?"Kaya notified.":"Notification failed — use Send Current Issues to Kaya; do not record the receipt again."}`:"Moved to Issues and Kaya was notified.");
    } catch (error) {
      alert(`Could not move this order to Issues: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setIssueSaving(false);
    }
  }

  async function resolveIssue(order: Order) {
    if (issueSaving) return;
    const restoredStatus = order.issue_previous_status && order.issue_previous_status !== "ISSUE" ? order.issue_previous_status : "ORDERED";
    if (!confirm(`Move "${order.item_name}" out of Issues and back to ${restoredStatus.toLowerCase()}?`)) return;
    setIssueSaving(true);
    try {
      const { error } = await supabase.from("order_requests").update({
        status: restoredStatus,
        issue_note: null,
        issue_reported_by: null,
        issue_reported_at: null,
        issue_previous_status: null,
        issue_acknowledged_at: null,
        issue_acknowledged_by: null,
      }).eq("id", order.id).select("id").single();
      if (error) throw error;
      ++historyVersion.current;
      setOrders(prev => prev.map(row => row.id === order.id ? { ...row, status:restoredStatus, issue_note:null, issue_reported_by:null, issue_reported_at:null, issue_previous_status:null, issue_acknowledged_at:null, issue_acknowledged_by:null } : row));
    } catch (error) {
      alert(`Could not resolve this issue: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setIssueSaving(false);
    }
  }

  async function sendFollowUp(order: Order) {
    const note = followUpNote.trim();
    if (!note) return alert("Type a note for Kaya first.");
    setFollowUpSending(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const res = await fetch("/api/order-follow-up", {
        method: "POST",
        headers: { "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
        body: JSON.stringify({ order_id:order.id, note }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not send follow-up");
      ++historyVersion.current;
      setOrders(prev => prev.map(o => o.id === order.id ? {
        ...o,
        last_follow_up_note:json.follow_up.note,
        last_follow_up_by:json.follow_up.sent_by,
        last_follow_up_at:json.follow_up.sent_at,
        follow_up_count:json.follow_up.count,
        follow_up_acknowledged_at:null,
        follow_up_acknowledged_by:null,
      } : o));
      setFollowUpId(null);
      setFollowUpNote("");
      alert(json.email_accepted === true ? "Follow-up saved. Kaya’s email was accepted for delivery." : "Follow-up saved in Order History, but Kaya’s email could not be confirmed. Ask her to check the order in the app.");
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not send follow-up");
    } finally {
      setFollowUpSending(false);
    }
  }

  async function sendPendingReminder() {
    if (!totalPending || pendingReminderSending) return;
    if (!confirm(`Send Kaya one reminder listing all ${totalPending} Pending item${totalPending === 1 ? "" : "s"} that still need to be ordered?`)) return;
    setPendingReminderSending(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/orders/pending-reminder", {
        method:"POST",
        headers:{ "Content-Type":"application/json", Authorization:`Bearer ${session.access_token}` },
      });
      const json = await response.json();
      if (!response.ok || !json.ok) throw new Error(json.error || "Could not send the Pending reminder");
      const counts = new Map<string, number>((json.orders || []).map((order: { id:string; count:number }) => [order.id, order.count]));
      ++historyVersion.current;
      setOrders(prev => prev.map(order => counts.has(order.id) && order.status === "PENDING" ? {
        ...order,
        last_follow_up_note:json.follow_up.note,
        last_follow_up_by:json.follow_up.sent_by,
        last_follow_up_at:json.follow_up.sent_at,
        follow_up_count:counts.get(order.id) ?? order.follow_up_count,
      } : order));
      alert(`One reminder was sent to Kaya with all ${json.count} Pending item${json.count === 1 ? "" : "s"}.`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not send the Pending reminder");
    } finally {
      setPendingReminderSending(false);
    }
  }

  async function sendFollowUpReminder(list:Order[]){
    if(followReminderSending||!list.length)return;
    if(!window.confirm(`Remind Kaya about ${list.length} outstanding follow-up item(s)? This will not replace the earlier notes or acknowledgments.`))return;
    setFollowReminderSending(true);
    try{
      const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Sign in again.");
      const res=await fetch("/api/orders/follow-up-reminder",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({order_ids:list.map(o=>o.id)})});
      const json=await res.json();if(!res.ok||!json.ok)throw new Error(json.error||"Could not send reminder.");
      const ids=new Set<string>(json.order_ids||[]);
      setOrders(prev=>prev.map(o=>ids.has(o.id)?{...o,last_follow_up_reminder_at:json.sent_at,last_follow_up_reminder_by:json.sent_by}:o));
      alert(`Reminder accepted for delivery to Kaya for ${json.count} item(s).`+(json.warning?" "+json.warning:""));
    }catch(e){alert(e instanceof Error?e.message:"Could not send reminder.");}
    finally{setFollowReminderSending(false);}
  }
  async function saveKayaNote(order:Order){
    if(kayaNoteSaving||!isKaya||!kayaNoteType||!kayaNoteText.trim())return;
    setKayaNoteSaving(true);
    try{
      const {data:{session}}=await supabase.auth.getSession();if(!session)throw new Error("Sign in again.");
      const res=await fetch("/api/orders/kaya-update",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},body:JSON.stringify({order_id:order.id,update_status:kayaNoteType,note:kayaNoteText.trim()})});
      const json=await res.json();if(!res.ok||!json.ok)throw new Error(json.error||"Could not save update.");
      setKayaNotes(prev=>[json.update,...prev.filter(n=>n.id!==json.update.id)]);
      setKayaNotesReload(n=>n+1);setKayaNoteOrder(null);setKayaNoteType("");setKayaNoteText("");
      alert(json.email_accepted?"Update saved. Jeremy’s notification was accepted for delivery.":"Update saved on the order. Jeremy’s email could not be confirmed; he can see it in the app.");
    }catch(e){alert(e instanceof Error?e.message:"Could not save update.");}
    finally{setKayaNoteSaving(false);}
  }

  function renderReceiptProblemFields() {
    return (
      <div style={{background:"rgba(245,158,11,.08)",border:"1px solid rgba(245,158,11,.28)",borderRadius:10,padding:12,marginBottom:14}}>
        <label style={{display:"flex",alignItems:"flex-start",gap:9,color:"#fde68a",fontSize:13,fontWeight:800,cursor:"pointer",lineHeight:1.4}}>
          <input
            type="checkbox"
            checked={receiptHadProblem}
            onChange={event=>{
              setReceiptHadProblem(event.target.checked);
              if (!event.target.checked) {
                setReceiptProblemType("");
                setReceiptPickupRequired(false);
                setReceiptProblemNote("");
              }
            }}
            style={{marginTop:2,width:17,height:17,accentColor:"#f59e0b"}}
          />
          There was a problem with how this item was received
        </label>
        {receiptHadProblem && (
          <div style={{marginTop:12}}>
            <label style={{display:"block",fontSize:11,fontWeight:900,color:"#fcd34d",marginBottom:5}}>WHAT WENT WRONG?</label>
            <select
              className="inp"
              value={receiptProblemType}
              onChange={event=>{
                const value = event.target.value;
                setReceiptProblemType(value);
                if (value === RECEIPT_EXCEPTION_OPTIONS[0]) setReceiptPickupRequired(true);
              }}
              style={{width:"100%",marginBottom:10}}
            >
              <option value="">Choose a reason…</option>
              {RECEIPT_EXCEPTION_OPTIONS.map(option=><option key={option} value={option}>{option}</option>)}
            </select>
            <label style={{display:"flex",alignItems:"center",gap:8,color:"#f0f6ff",fontSize:12,fontWeight:700,cursor:"pointer",marginBottom:10}}>
              <input type="checkbox" checked={receiptPickupRequired} onChange={event=>setReceiptPickupRequired(event.target.checked)} style={{width:16,height:16,accentColor:"#f59e0b"}} />
              ASC staff had to pick up the item
            </label>
            <label style={{display:"block",fontSize:11,fontWeight:900,color:"#fcd34d",marginBottom:5}}>DETAILS (OPTIONAL)</label>
            <textarea
              value={receiptProblemNote}
              onChange={event=>setReceiptProblemNote(event.target.value.slice(0,500))}
              rows={3}
              placeholder="Add anything else that should be kept in the record."
              style={{width:"100%",borderRadius:9,border:"1px solid rgba(245,158,11,.3)",background:"#0f172a",color:"#f0f6ff",padding:"10px 11px",fontSize:13,fontFamily:"inherit",outline:"none",resize:"vertical"}}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="root">
        <div className="wrap">
          {detailsOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!detailsSaving)setDetailsOrder(null);}}>
              <div style={{width:"min(430px,100%)",background:"#111827",border:"1px solid rgba(96,165,250,.35)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>Order Numbers</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:16}}>{detailsOrder.item_name}</div>
                <label style={{display:"block",fontSize:11,fontWeight:900,color:"#93c5fd",marginBottom:5}}>PO NUMBER</label>
                <input className="inp" value={poNumber} maxLength={120} onChange={event=>setPoNumber(event.target.value)} placeholder="Enter purchase order number" style={{width:"100%",marginBottom:12}} />
                <label style={{display:"block",fontSize:11,fontWeight:900,color:"#93c5fd",marginBottom:5}}>SHIPPING / TRACKING NUMBER</label>
                <input className="inp" value={trackingNumber} maxLength={120} onChange={event=>setTrackingNumber(event.target.value)} placeholder="Enter shipping or tracking number" style={{width:"100%",marginBottom:8}} />
                <p style={{fontSize:11,color:"#94a3b8",lineHeight:1.5}}>These numbers stay attached to this specific order and can be found using the search box.</p>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={detailsSaving} onClick={()=>setDetailsOrder(null)}>Cancel</button>
                  <button type="button" className="ordered-btn" style={{gridColumn:"auto"}} disabled={detailsSaving} onClick={saveOrderDetails}>{detailsSaving?"Saving…":"Save Numbers"}</button>
                </div>
              </div>
            </div>
          ),document.body)}
          {receivingOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!receiveSaving)setReceivingOrder(null);}}>
              <div style={{width:"min(430px,100%)",maxHeight:"calc(100vh - 32px)",overflowY:"auto",background:"#111827",border:"1px solid rgba(248,113,113,.28)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>📦 Add & Receive</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:16}}>{receivingOrder.item_name}</div>
                <label style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>AMOUNT RECEIVED ({receivingOrder.unit||"units"})</label>
                <input className="inp" inputMode="numeric" value={receiveQty} onChange={event=>setReceiveQty(event.target.value.replace(/\D/g,""))} style={{marginBottom:12,fontSize:18,fontWeight:900,textAlign:"center"}} />
                {receivingOrder.purchase_pack_size && <div style={{display:"flex",gap:8,marginBottom:12}}><button type="button" className="received-only-btn" onClick={()=>setReceiveQty(String(receivingOrder.purchase_pack_size))}>1 BX = {receivingOrder.purchase_pack_size} EA</button><button type="button" className="received-only-btn" onClick={()=>setReceiveQty(String(2*receivingOrder.purchase_pack_size!))}>2 BX = {2*receivingOrder.purchase_pack_size} EA</button></div>}
                <label style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>INVOICE PRICE PER PACKAGE (OPTIONAL)</label>
                <input className="inp" inputMode="decimal" value={receivePrice} onChange={event=>setReceivePrice(event.target.value.replace(/[^0-9.]/g,""))} placeholder="Leave blank if unknown" style={{marginBottom:12}} />
                {receivePrice.trim() && (
                  <>
                    <label style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>RECEIVED COUNT UNITS COVERED BY THIS PRICE</label>
                    <input className="inp" inputMode="numeric" value={receiveUnitsPerPackage} onChange={event=>setReceiveUnitsPerPackage(event.target.value.replace(/\D/g,""))} style={{marginBottom:12}} />
                    <p style={{fontSize:12,color:"#94a3b8"}}>If receiving boxes with a price per box, enter 1. If receiving individual units with a price per box of 10, enter 10.</p>
                  </>
                )}
                {renderReceiptProblemFields()}
                <div style={{fontSize:11,color:"#64748b",lineHeight:1.5,marginBottom:14}}>This adds only the amount entered to Main Sterile Supply. The order remains open in Partial Deliveries until all ordered units are received.</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={receiveSaving} onClick={()=>setReceivingOrder(null)}>Cancel</button>
                  <button type="button" className="receive-btn" disabled={receiveSaving} onClick={addReceivedInventory}>{receiveSaving ? "Adding…" : "Add & Receive"}</button>
                </div>
              </div>
            </div>
          ), document.body)}
          {orderingOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!updatingOrderId)setOrderingOrder(null);}}>
              <div style={{width:"min(430px,100%)",background:"#111827",border:"1px solid rgba(248,113,113,.3)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>✅ Mark Ordered</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:16}}>{orderingOrder.item_name}</div>
                <label htmlFor="actual-ordered-qty" style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>AMOUNT ACTUALLY ORDERED {orderingOrder.purchase_pack_size?`(BX · ${orderingOrder.purchase_pack_size} EA/box)`:orderingOrder.unit||""}</label>
                <input id="actual-ordered-qty" className="inp" autoFocus inputMode="numeric" value={orderedQty} onChange={event=>setOrderedQty(event.target.value.replace(/\D/g,""))} onKeyDown={event=>{if(event.key === "Enter") void markOrdered();}} style={{width:"100%",marginBottom:8,fontSize:22,fontWeight:900,textAlign:"center"}} />
                <label htmlFor="ordered-unit-price" style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>ACTUAL PRICE PER {orderingOrder.purchase_pack_size?"BOX":"ORDERED COUNT UNIT"} ($)</label>
                <input id="ordered-unit-price" className="inp" type="number" min=".0001" step=".0001" value={orderedPrice} onChange={event=>setOrderedPrice(event.target.value)} placeholder="Leave blank if cost is unknown" style={{width:"100%",marginBottom:8}} />
                <p style={{fontSize:12,color:"#cbd5e1"}}>{orderingOrder.purchase_pack_size?"Enter the price for one full box.":"If quantity is boxes, enter price per box; if each, enter price per each."} {orderingOrder.requested_unit_price != null && <>Saved-price estimate: ${(Number(orderingOrder.requested_unit_price)*(orderingOrder.purchase_pack_size||1)).toFixed(4)} — confirm the package basis before using it.</>}</p>
                <p style={{fontSize:14,fontWeight:800}}>Order total: {orderedPrice.trim() && Number(orderedPrice)>0 ? `$${(Number(orderedQty)*Number(orderedPrice)).toFixed(2)}` : "Cost unknown"}</p>
                <div style={{fontSize:11,color:"#94a3b8",lineHeight:1.5,marginBottom:14}}>Requested: <strong style={{color:"#f0f6ff"}}>{orderingOrder.qty_requested/(orderingOrder.purchase_pack_size||1)}</strong> {orderingOrder.purchase_pack_size?`BX (${orderingOrder.qty_requested} EA)`:orderingOrder.unit || "units"}. Change the number above if a different amount was ordered.</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={updatingOrderId === orderingOrder.id} onClick={()=>setOrderingOrder(null)}>Cancel</button>
                  <button type="button" className="ordered-btn" style={{gridColumn:"auto"}} disabled={updatingOrderId === orderingOrder.id || !orderedQty} onClick={()=>void markOrdered()}>{updatingOrderId === orderingOrder.id ? "Saving…" : "Save as Ordered"}</button>
                </div>
              </div>
            </div>
          ), document.body)}
          {receivedOnlyOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!receivedOnlySaving)setReceivedOnlyOrder(null);}}>
              <div style={{width:"min(430px,100%)",maxHeight:"calc(100vh - 32px)",overflowY:"auto",background:"#111827",border:"1px solid rgba(16,185,129,.3)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>✅ Record Received Only</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:16}}>{receivedOnlyOrder.item_name}</div>
                <label style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>AMOUNT RECEIVED THIS DELIVERY</label>
                <input className="inp" inputMode="numeric" value={receivedOnlyQty} onChange={event=>setReceivedOnlyQty(event.target.value.replace(/\D/g,""))} style={{marginBottom:12,fontSize:18,fontWeight:900,textAlign:"center"}} />
                <label htmlFor="receipt-only-price" style={{display:"block",fontSize:11,fontWeight:800,color:"#94a3b8",marginBottom:5}}>INVOICE PRICE PER RECEIVED COUNT UNIT ($)</label>
                <input id="receipt-only-price" className="inp" type="number" min=".0001" step=".0001" value={receivedOnlyPrice} onChange={event=>setReceivedOnlyPrice(event.target.value)} placeholder="Optional — otherwise uses ordered price estimate" style={{width:"100%",marginBottom:12}} />
                {renderReceiptProblemFields()}
                <div style={{fontSize:11,color:"#fcd34d",background:"rgba(245,158,11,.08)",border:"1px solid rgba(245,158,11,.2)",borderRadius:8,padding:"8px 10px",lineHeight:1.5,marginBottom:14}}>This records only the delivery amount. Any missing quantity stays in Partial Deliveries. It does NOT increase the on-hand inventory number.</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={receivedOnlySaving} onClick={()=>setReceivedOnlyOrder(null)}>Cancel</button>
                  <button type="button" className="received-only-btn" disabled={receivedOnlySaving} onClick={saveReceivedOnly}>{receivedOnlySaving ? "Saving…" : "Save Receipt Only"}</button>
                </div>
              </div>
            </div>
          ), document.body)}
          {editingReceiptOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!receiptNoteSaving)setEditingReceiptOrder(null);}}>
              <div style={{width:"min(430px,100%)",maxHeight:"calc(100vh - 32px)",overflowY:"auto",background:"#111827",border:"1px solid rgba(245,158,11,.35)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>📝 Receiving Record</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:14}}>{editingReceiptOrder.item_name}</div>
                {renderReceiptProblemFields()}
                <div style={{fontSize:11,color:"#94a3b8",lineHeight:1.5,marginBottom:14}}>This stays attached to the received order so you have a record of what happened.</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={receiptNoteSaving} onClick={()=>setEditingReceiptOrder(null)}>Cancel</button>
                  <button type="button" className="received-only-btn" style={{background:"#b45309"}} disabled={receiptNoteSaving} onClick={saveReceiptProblem}>{receiptNoteSaving ? "Saving…" : "Save Record"}</button>
                </div>
              </div>
            </div>
          ), document.body)}
          {issueOrder && createPortal((
            <div style={{position:"fixed",inset:0,zIndex:1000,background:"rgba(2,6,23,.82)",display:"grid",placeItems:"center",padding:16}} onClick={()=>{if(!issueSaving)setIssueOrder(null);}}>
              <div style={{width:"min(430px,100%)",maxHeight:"calc(100dvh - 32px)",overflowY:"auto",background:"#111827",border:"1px solid rgba(249,115,22,.35)",borderRadius:18,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.55)"}} onClick={event=>event.stopPropagation()}>
                <div style={{fontSize:18,fontWeight:900,marginBottom:4}}>{issueOrder.status==="ISSUE"?"Record delivery · Issue remains open":"⚠️ Move to Issues"}</div>
                <div style={{fontSize:13,color:"#cbd5e1",marginBottom:14}}>{issueOrder.item_name}</div>
                {issueOrder.status!=="ISSUE"&&<><label style={{display:"block",fontSize:11,fontWeight:800,color:"#fdba74",marginBottom:5}}>WHAT IS THE ISSUE?</label>
                <textarea value={issueNote} onChange={event=>setIssueNote(event.target.value.slice(0,500))} rows={4} placeholder="Example: Wrong quantity delivered, damaged box, or vendor follow-up needed." style={{width:"100%",borderRadius:9,border:"1px solid rgba(249,115,22,.3)",background:"#0f172a",color:"#f0f6ff",padding:"10px 11px",fontSize:13,fontFamily:"inherit",outline:"none",resize:"vertical",marginBottom:12}} />
                </>}
                 {canReceiveIssue(issueOrder)&&<div style={{background:"#0f172a",border:"1px solid #334155",borderRadius:10,padding:12,marginBottom:12}}>
                   <div style={{fontSize:13,marginBottom:8}}>Ordered: {issueOrder.qty_actual_ordered??issueOrder.qty_requested} · Received: {issueOrder.qty_actual_received??0} · <strong style={{color:"#fdba74"}}>Remaining: {remainingOnOrder(issueOrder)} {issueOrder.unit}</strong></div>
                   <label htmlFor="issue-receive-qty" style={{display:"block",fontSize:12,fontWeight:800}}>Amount actually received this delivery ({issueOrder.unit||"units"})</label>
                   <div style={{display:"flex",gap:8,margin:"8px 0"}}><button type="button" className="received-only-btn" style={{width:48,background:"#334155"}} disabled={issueSaving||Number(issueQty)<=0} onClick={()=>setIssueQty(String(Math.max(0,Number(issueQty)-1)))}>−</button><input id="issue-receive-qty" className="inp" inputMode="numeric" value={issueQty} placeholder="0" onChange={e=>setIssueQty(e.target.value.replace(/\D/g,""))} style={{textAlign:"center",fontSize:18}}/><button type="button" className="received-only-btn" style={{width:48}} disabled={issueSaving||Number(issueQty)>=remainingOnOrder(issueOrder)} onClick={()=>setIssueQty(String(Math.min(remainingOnOrder(issueOrder),(Number(issueQty)||0)+1)))}>+</button></div>
                   <div style={{fontSize:12,color:"#94a3b8",marginBottom:8}}>Leave blank if nothing arrived. {Number(issueQty)>remainingOnOrder(issueOrder)?"Quantity exceeds the remaining order.":"Remaining after this receipt: "+(remainingOnOrder(issueOrder)-(Number(issueQty)||0))+" "+(issueOrder.unit||"")}</div>
                   {Number(issueQty)>0&&<div style={{display:"grid",gap:8,fontSize:13}}><label><input type="radio" name="issue-inventory" checked={issueAddInventory} onChange={()=>setIssueAddInventory(true)}/> Add received quantity to Main Sterile Supply</label><label><input type="radio" name="issue-inventory" checked={!issueAddInventory} onChange={()=>setIssueAddInventory(false)}/> Already counted in inventory — record receipt only</label></div>}
                 </div>}
                 <div style={{fontSize:12,color:"#94a3b8",lineHeight:1.5,marginBottom:14}}>The order stays in Issues, and Kaya is notified. Only the amount received is recorded. Any remaining quantity stays outstanding.</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                  <button type="button" className="received-only-btn" style={{background:"#334155"}} disabled={issueSaving} onClick={()=>setIssueOrder(null)}>Cancel</button>
                  <button type="button" className="received-only-btn" style={{background:"#ea580c"}} disabled={issueSaving || (issueOrder.status!=="ISSUE"&&!issueNote.trim()) || (issueOrder.status==="ISSUE"&&Number(issueQty)<=0) || Number(issueQty)>remainingOnOrder(issueOrder)} onClick={markAsIssue}>{issueSaving ? "Saving…" : issueOrder.status==="ISSUE"?"Record Receipt":Number(issueQty)>0?"Record & Move to Issues":"Move to Issues"}</button>
                </div>
              </div>
            </div>
          ), document.body)}
          <button onClick={() => router.push(isKaya?"/kaya":"/")} className="back-btn">← Back</button>
          {isAndrea&&<div style={{margin:"0 0 12px",padding:"10px 12px",borderRadius:10,background:"rgba(245,158,11,.1)",border:"1px solid rgba(245,158,11,.25)",color:"#fde68a",fontSize:12,fontWeight:750}}>Andrea ordering coverage: review Pending items and use <strong>Mark Ordered</strong> after placing each order.</div>}
          {isKaya===false&&!isAndrea&&<button onClick={() => router.push("/order-spending")} className="back-btn" style={{marginLeft:8}}>💵 Order Spending</button>}

          <div className="header">
            <div className="header-title">📋 Order History</div>
            <div className="header-sub">Complete timeline of all order requests and their status</div>
          </div>

          <div className="stats-row">
            <button type="button" className={`stat ${orderView === "ALL" ? "active" : ""}`} aria-pressed={orderView === "ALL"} onClick={()=>{setOrderView("ALL");setStatusFilter("ALL");}}>
              <div className="stat-val">{totalOrders}</div>
              <div className="stat-lbl">Total</div>
            </button>
            <button type="button" className={`stat ${orderView === "ORDERS" && statusFilter === "PENDING" ? "active" : ""}`} aria-pressed={orderView === "ORDERS" && statusFilter === "PENDING"} onClick={()=>{setOrderView("ORDERS");setStatusFilter("PENDING");}}>
              <div className="stat-val" style={{ color:"#fcd34d" }}>{totalPending}</div>
              <div className="stat-lbl">Pending</div>
            </button>
            <button type="button" className={`stat ${orderView === "ORDERS" && statusFilter === "ORDERED" ? "active" : ""}`} aria-pressed={orderView === "ORDERS" && statusFilter === "ORDERED"} onClick={()=>{setOrderView("ORDERS");setStatusFilter("ORDERED");}}>
              <div className="stat-val" style={{ color:"#ef4444" }}>{totalOrdered}</div>
              <div className="stat-lbl">Ordered</div>
            </button>
            <button type="button" className={`stat ${orderView === "ORDERS" && statusFilter === "BACKORDERED" ? "active" : ""}`} aria-pressed={orderView === "ORDERS" && statusFilter === "BACKORDERED"} onClick={()=>{setOrderView("ORDERS");setStatusFilter("BACKORDERED");}}>
              <div className="stat-val" style={{ color:"#fca5a5" }}>{totalBackordered}</div>
              <div className="stat-lbl">Backordered</div>
            </button>
            <button type="button" className={`stat ${orderView === "ORDERS" && statusFilter === "RECEIVED" ? "active" : ""}`} aria-pressed={orderView === "ORDERS" && statusFilter === "RECEIVED"} onClick={()=>{setOrderView("ORDERS");setStatusFilter("RECEIVED");}}>
              <div className="stat-val" style={{ color:"#6ee7b7" }}>{totalReceived}</div>
              <div className="stat-lbl">Received</div>
            </button>
            <button type="button" className={`stat ${orderView === "ORDERS" && statusFilter === "CANCELLED" ? "active" : ""}`} aria-pressed={orderView === "ORDERS" && statusFilter === "CANCELLED"} onClick={()=>{setOrderView("ORDERS");setStatusFilter("CANCELLED");}}>
              <div className="stat-val" style={{ color:"#cbd5e1" }}>{totalCancelled}</div>
              <div className="stat-lbl">Canceled</div>
            </button>
            <button type="button" className={`stat ${orderView === "ISSUES" ? "active" : ""}`} aria-pressed={orderView === "ISSUES"} onClick={()=>{setOrderView("ISSUES");setStatusFilter("ALL");}}>
              <div className="stat-val" style={{ color:"#fdba74" }}>{totalIssues}</div>
              <div className="stat-lbl">Issues</div>
            </button>
          </div>

          <div className="view-tabs">
            <button type="button" className={`view-tab ${orderView==="LATE"?"issue-active":""}`} onClick={()=>{setOrderView("LATE");setStatusFilter("ALL");}}>Needs Follow-Up ({followUpOrders.length})</button>
            <button type="button" className={`view-tab ${orderView === "ORDERS" && statusFilter === "ALL" ? "active" : ""}`} onClick={()=>{setOrderView("ORDERS");setStatusFilter("ALL");}}>📋 Active ({totalActiveOrders})</button>
            <button type="button" className={`view-tab ${orderView==="PARTIAL"?"note-active":""}`} style={{gridColumn:"1/-1"}} aria-pressed={orderView==="PARTIAL"} onClick={()=>{setOrderView("PARTIAL");setStatusFilter("ALL");}}>📦 Partial Deliveries ({totalPartial})</button>
            <button type="button" className={`view-tab ${orderView === "NOTES" ? "note-active" : ""}`} onClick={()=>{setOrderView("NOTES");setStatusFilter("ALL");}}>📝 Notes ({totalActiveNotes})</button>
            <button type="button" className={`view-tab ${orderView === "ISSUES" ? "issue-active" : ""}`} onClick={()=>{setOrderView("ISSUES");setStatusFilter("ALL");}}>⚠️ Issues ({totalIssues})</button>
          </div>

          {isKaya===false&&!isAndrea&&<button type="button" className={`view-tab ${orderView==="KAYA_UPDATES"?"active":""}`} aria-pressed={orderView==="KAYA_UPDATES"} onClick={()=>setOrderView("KAYA_UPDATES")}>Kaya Updates</button>}
          {orderView==="PARTIAL"&&<p style={{color:"#fcd34d",fontSize:13}}>Orders with some stock received and a quantity still outstanding. Newly partial deliveries are included in Kaya’s next weekday follow-up email if still missing. Receive only the remaining delivery; no new order is needed.</p>}
          {orderView==="LATE" && <p>Only actual manual or automatic delivery follow-ups appear here. New partial deliveries are included in the next weekday morning follow-up if still outstanding. Other automatic follow-ups are sent after five weekdays without delivery or an update, after any expected delivery date. Waiting for Kaya to acknowledge appears first; acknowledged follow-ups stay until received. Newly ordered items and bulk Pending reminders do not appear.</p>}
          <div className="controls">
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search item, vendor, staff…" className="inp" />
            <select value={staffFilter} onChange={e => setStaffFilter(e.target.value)} className="inp inp-sel">
              <option value="ALL">All Staff</option>
              {staffList.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          {isKaya===false && !isAndrea && orderView === "ORDERS" && statusFilter === "PENDING" && totalPending > 0 && (
            <div className="pending-reminder-panel">
              <div className="pending-reminder-copy"><strong>{totalPending} Pending item{totalPending === 1 ? "" : "s"}</strong><br />Send Kaya one email containing the complete list.</div>
              <button type="button" className="reminder-btn" disabled={pendingReminderSending} onClick={sendPendingReminder}>
                {pendingReminderSending ? "Sending…" : "🔔 Remind Kaya"}
              </button>
            </div>
          )}

          {isKaya===false&&!isAndrea&&orderView==="LATE"&&followUpOrders.length>0&&<div className="pending-reminder-panel">
            <div className="pending-reminder-copy"><strong>{followUpOrders.length} outstanding follow-up item(s)</strong><br/>Send Kaya one reminder containing all actual follow-ups.</div>
            <button type="button" className="reminder-btn" disabled={followReminderSending} onClick={()=>sendFollowUpReminder(followUpOrders)}>{followReminderSending?"Sending…":"🔔 Remind Kaya — All Follow-Ups"}</button>
          </div>}
          {kayaNotesError&&!isAndrea&&<p role="alert" style={{color:"#fcd34d"}}>{kayaNotesError}</p>}
          {orderView!=="KAYA_UPDATES"&&<div className="count">Showing {filtered.length} of {totalOrders} orders</div>}

          {orderView==="KAYA_UPDATES" ? <KayaUpdates /> : loading ? (
            <div className="loading">Loading order history…</div>
          ) : filtered.length === 0 ? (
            <div className="empty">No orders match your filters.</div>
          ) : (
            <div className="timeline">
              {filtered.map(order => (
                <div key={order.id} className="tl-item">
                  <div className={"tl-dot " + order.status} />
                  <div className={"tl-card " + order.status}>
                    <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between", gap:8, marginBottom:6 }}>
                      <div className="tl-name">{order.item_name}</div>
                      <span className={getBadgeClass(order.status)}>{order.status==="AWAITING"?(isPartialDelivery(order)?"PARTIALLY RECEIVED":"AWAITING DELIVERY"):order.status}</span>
                    </div>
                    <div className="tl-ref">Reference #: {order.reference_number || "Not set"}</div>
                    <div className="tl-meta">
                      {order.vendor || "—"} · {order.unit || "—"}<br />
                      <strong style={{ color:"#f0f6ff" }}>Requested by: {order.requested_by}</strong> · {formatDate(order.created_at)}<br />
                      Qty Requested: <strong style={{ color:"#f0f6ff" }}>{order.purchase_pack_size?`${order.qty_requested/order.purchase_pack_size} BX (${order.qty_requested} EA)`:order.qty_requested}</strong>
                      {order.qty_actual_ordered && (
                        <span style={{ color:"#fcd34d" }}> · Qty Ordered: <strong>{order.qty_actual_ordered}</strong></span>
                      )}
                      {(deliveryStates.includes(order.status)||order.status==="ISSUE")&&remainingOnOrder(order)>0&&<span style={{color:"#fdba74"}}> · Outstanding: <strong>{remainingOnOrder(order)} {order.unit}</strong></span>}
                      {order.qty_actual_received && (
                        <span style={{ color:"#6ee7b7" }}> · Received: <strong>{order.qty_actual_received}</strong></span>
                      )}
                    </div>
                    {isPartialDelivery(order)&&<div style={{marginTop:10,padding:"10px 12px",border:"1px solid rgba(245,158,11,.4)",borderRadius:9,background:"rgba(245,158,11,.09)",color:"#fde68a",fontSize:14}}><strong>{remainingOnOrder(order)} {order.unit||"units"} still missing</strong><div style={{fontSize:12,marginTop:4}}>{order.qty_actual_received} of {order.qty_actual_ordered??order.qty_requested} received. Original order remains open.</div></div>}
                    <div style={{fontSize:12,color:"#cbd5e1",marginTop:8,lineHeight:1.6}}>
                      Requested estimate: {order.requested_total != null ? `$${Number(order.requested_total).toFixed(2)}` : "Cost unknown"} · Ordered: {order.ordered_total != null ? `$${Number(order.ordered_total).toFixed(2)}` : "Cost unknown"}<br />
                      Received cost recorded: ${Number(order.received_spend || 0).toFixed(2)}{Number(order.received_estimated_qty)>0 ? " (includes ordered-price estimates)" : ""}{Number(order.received_unpriced_qty)>0 ? ` · ${order.received_unpriced_qty} received units have unknown cost` : ""}
                    </div>
                    <div style={{marginTop:9,padding:"9px 10px",border:"1px solid rgba(96,165,250,.25)",borderRadius:8,background:"rgba(30,64,175,.09)",fontSize:12,lineHeight:1.55,color:"#cbd5e1"}}>
                      <strong style={{color:"#93c5fd"}}>PO #:</strong> {order.po_number || "Not entered"}<br />
                      <strong style={{color:"#93c5fd"}}>Shipping / Tracking #:</strong> {order.shipping_tracking_number || "Not entered"}
                      {!isAndrea && <button type="button" onClick={()=>openOrderDetails(order)} style={{display:"block",marginTop:7,border:"1px solid rgba(96,165,250,.35)",borderRadius:7,background:"rgba(37,99,235,.18)",color:"#bfdbfe",padding:"7px 10px",fontWeight:800,cursor:"pointer"}}>{order.po_number||order.shipping_tracking_number?"Edit Order Numbers":"Add PO / Shipping Numbers"}</button>}
                    </div>
                    {!isAndrea&&!isKaya&&order.qty_actual_ordered!=null&&<PurchaseDetails key={order.id} order={order}/>}
                    {order.status==="PENDING" && !isAndrea && (
                      <div style={{marginTop:10,padding:"10px 11px",background:"rgba(16,185,129,.08)",border:"1px solid rgba(16,185,129,.28)",borderRadius:9}}>
                        <label style={{display:"block",fontSize:11,fontWeight:900,color:"#6ee7b7",marginBottom:5}}>ITEM PRICE PER ORDER COUNT UNIT</label>
                        <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) auto",gap:8}}>
                          <input
                            className="inp"
                            type="number"
                            min=".0001"
                            step=".0001"
                            inputMode="decimal"
                            value={pendingPriceInputs[order.id] ?? (order.requested_unit_price != null ? String(order.requested_unit_price) : "")}
                            onChange={event=>setPendingPriceInputs(prev=>({...prev,[order.id]:event.target.value}))}
                            placeholder="Enter price"
                            style={{width:"100%"}}
                          />
                          <button type="button" disabled={pendingPriceSavingId===order.id} onClick={()=>savePendingItemPrice(order)} style={{border:0,borderRadius:8,background:"#059669",color:"#fff",padding:"9px 12px",fontWeight:900,cursor:"pointer"}}>
                            {pendingPriceSavingId===order.id?"Saving…":"Save Price"}
                          </button>
                        </div>
                        <div style={{fontSize:10,color:"#94a3b8",marginTop:6,lineHeight:1.4}}>Use price per {order.unit || "ordered unit"}. This updates the inventory item and automatically fills the price when Kaya marks it Ordered.</div>
                      </div>
                    )}
                    {order.item_note && !["RECEIVED","CANCELLED"].includes(order.status) && (
                      <div style={{ fontSize:13, color:"#dbeafe", marginTop:10, marginBottom:10, background:"rgba(30,64,175,.2)", border:"2px solid rgba(96,165,250,.65)", borderRadius:9, padding:"10px 11px", lineHeight:1.5 }}>
                        <div style={{fontSize:10,fontWeight:900,color:"#93c5fd",letterSpacing:".7px",textTransform:"uppercase",marginBottom:4}}>📦 Item / Box Information — Please Read</div>
                        <strong>{order.item_note}</strong>
                      </div>
                    )}
                    {order.notes && !["RECEIVED","CANCELLED"].includes(order.status) && (
                      <div style={{ fontSize:13, color:"#ffedd5", marginTop:10, marginBottom:10, background:"rgba(154,52,18,.22)", border:"2px solid rgba(249,115,22,.65)", borderRadius:9, padding:"10px 11px", lineHeight:1.5 }}>
                        <div style={{fontSize:10,fontWeight:900,color:"#fdba74",letterSpacing:".7px",textTransform:"uppercase",marginBottom:4}}>📝 Order Note for Kaya — Please Read</div>
                        <strong>{order.notes}</strong>
                      </div>
                    )}
                    {order.status === "CANCELLED" && (
                      <div style={{fontSize:12,color:"#cbd5e1",marginTop:8,background:"rgba(100,116,139,.12)",border:"1px solid rgba(148,163,184,.3)",borderRadius:7,padding:"8px 9px",lineHeight:1.45}}>
                        🚫 <strong>Order canceled — please disregard.</strong>
                        {order.cancelled_at && <><br /><span style={{color:"#94a3b8"}}>{order.cancelled_by || "Staff"} · {formatTime(order.cancelled_at)}{order.cancellation_email_status === "SENT" ? " · Ordering contact emailed" : ""}</span></>}
                      </div>
                    )}
                    {order.receipt_exception_type && (
                      <div style={{fontSize:12,color:"#fef3c7",marginTop:8,background:"rgba(245,158,11,.1)",border:"1px solid rgba(245,158,11,.35)",borderRadius:8,padding:"9px 10px",lineHeight:1.5}}>
                        ⚠️ <strong>Receiving problem:</strong> {order.receipt_exception_type}
                        {order.receipt_pickup_required && <><br /><strong>🚗 ASC staff had to pick up the item.</strong></>}
                        {order.receipt_exception_note && <><br /><span>{order.receipt_exception_note}</span></>}
                        {order.receipt_exception_recorded_at && (
                          <><br /><span style={{color:"#94a3b8"}}>Recorded by {order.receipt_exception_recorded_by || "Staff"} · {formatTime(order.receipt_exception_recorded_at)}</span></>
                        )}
                      </div>
                    )}
                    {order.issue_note && (
                      <div style={{fontSize:12,color:"#fed7aa",marginTop:8,background:"rgba(249,115,22,.1)",border:"1px solid rgba(249,115,22,.3)",borderRadius:7,padding:"8px 9px",lineHeight:1.45}}>
                        ⚠️ <strong>Issue:</strong> {order.issue_note}
                        {order.issue_reported_at && <><br /><span style={{color:"#94a3b8"}}>{order.issue_reported_by || "Staff"} · {formatTime(order.issue_reported_at)}</span></>}
                        {order.issue_acknowledged_at ? (
                          <><br /><span style={{color:"#6ee7b7"}}>✓ Acknowledged by {order.issue_acknowledged_by || "Kaya"} · {formatTime(order.issue_acknowledged_at)}</span></>
                        ) : (
                          <><br /><span style={{color:"#fcd34d"}}>Waiting for Kaya to acknowledge</span>{isKaya && <button type="button" disabled={acknowledgementSaving===`${order.id}:ISSUE`} onClick={()=>acknowledgeOrder(order,"ISSUE")} style={{display:"block",marginTop:7,border:0,borderRadius:7,background:"#059669",color:"#fff",padding:"8px 11px",fontWeight:900,cursor:"pointer"}}>{acknowledgementSaving===`${order.id}:ISSUE`?"Saving…":"Acknowledge & Add Note"}</button>}</>
                        )}
                      </div>
                    )}
                    {!isAndrea && isKaya !== null &&
                      <IssueShippingPhotos key={order.id} orderId={order.id} issueAt={order.issue_reported_at} activeIssue={order.status === "ISSUE"}
                        canUpload={!isKaya && order.status === "ISSUE" && Boolean(order.issue_reported_at)} />}
                    {order.last_follow_up_note && order.last_follow_up_at && (
                      <div style={{ fontSize:11, color:"#d8b4fe", marginTop:8, background:"rgba(168,85,247,0.08)", border:"1px solid rgba(168,85,247,0.25)", borderRadius:7, padding:"7px 9px", lineHeight:1.45 }}>
                        💬 <strong>Last follow-up:</strong> {order.last_follow_up_note}<br />
                        <span style={{ color:"#64748b" }}>{order.last_follow_up_by || "Staff"} · {formatTime(order.last_follow_up_at)}{(order.follow_up_count || 0) > 1 ? ` · ${order.follow_up_count} follow-ups` : ""}</span>
                        {pendingReminderCompletedByOrdering(order) && !order.follow_up_acknowledged_at ? (
                          <><br /><span style={{color:"#6ee7b7"}}>✓ Pending reminder completed when marked ordered · {formatTime(order.confirmed_at!)}</span></>
                        ) : order.follow_up_acknowledged_at ? (
                          <><br /><span style={{color:"#6ee7b7"}}>✓ {order.follow_up_acknowledged_by === "Kaya (duplicate cleared)" ? "Duplicate cleared by Kaya" : `Acknowledged by ${order.follow_up_acknowledged_by || "Kaya"}`} · {formatTime(order.follow_up_acknowledged_at)}</span></>
                        ) : (
                          <><br /><span style={{color:"#fcd34d"}}>Waiting for Kaya to acknowledge</span>{isKaya && <button type="button" disabled={acknowledgementSaving===`${order.id}:FOLLOW_UP`} onClick={()=>acknowledgeOrder(order,"FOLLOW_UP")} style={{display:"block",marginTop:7,border:0,borderRadius:7,background:"#059669",color:"#fff",padding:"8px 11px",fontWeight:900,cursor:"pointer"}}>{acknowledgementSaving===`${order.id}:FOLLOW_UP`?"Saving…":"Acknowledge & Add Note"}</button>}
                            {isKaya && (order.follow_up_count ?? 0) > 1 && waitingForFollowUpAcknowledgment(order) && (
                              <button type="button" className="btn" style={{ display:"block", marginTop:7 }} disabled={Boolean(acknowledgementSaving)} onClick={() => acknowledgeOrder(order, "FOLLOW_UP", true)}>
                                Already followed up · Clear duplicate
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {order.last_follow_up_reminder_at&&order.last_follow_up_at&&Date.parse(order.last_follow_up_reminder_at)>=Date.parse(order.last_follow_up_at)&&<p style={{fontSize:11,color:"#c4b5fd",marginTop:7}}>🔔 Last reminder: {formatTime(order.last_follow_up_reminder_at)} · {order.last_follow_up_reminder_by||"Staff"}</p>}
                    {isKaya===false&&!isAndrea&&orderView==="LATE"&&hasSentDeliveryFollowUp(order)&&<button type="button" className="followup-btn" style={{marginTop:10}} disabled={followReminderSending} onClick={()=>sendFollowUpReminder([order])}>{followReminderSending?"Sending…":"🔔 Remind Kaya About This Item"}</button>}
                    {!isAndrea&&(notesByOrder.get(order.id)?.length??0)>0&&<div style={{marginTop:10,border:"1px solid rgba(52,211,153,.3)",borderRadius:9,padding:10,background:"rgba(16,185,129,.08)",fontSize:12}}>
                      <strong style={{color:"#a7f3d0"}}>Kaya’s latest update · {kayaNoteLabel(notesByOrder.get(order.id)![0])}</strong>
                      <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",marginTop:5}}>{notesByOrder.get(order.id)![0].response_note}</div>
                      <div style={{color:"#94a3b8",marginTop:4}}>{orderDetailTime(notesByOrder.get(order.id)![0].acknowledged_at)}</div>
                      {(notesByOrder.get(order.id)?.length??0)>1&&<details style={{marginTop:8}}><summary style={{cursor:"pointer",color:"#a7f3d0"}}>Earlier updates ({(notesByOrder.get(order.id)?.length??1)-1})</summary>{notesByOrder.get(order.id)!.slice(1).map(n=><div key={n.id} style={{borderTop:"1px solid #334155",marginTop:8,paddingTop:8,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}><strong>{kayaNoteLabel(n)}</strong> · {orderDetailTime(n.acknowledged_at)}<div>{n.response_note}</div></div>)}</details>}
                    </div>}
                    {isKaya&&["PENDING","ORDERED","BACKORDERED","AWAITING","ISSUE"].includes(order.status)&&<div style={{marginTop:10}}>
                      {kayaNoteOrder!==order.id?<button type="button" className="followup-btn" disabled={kayaNoteSaving} onClick={()=>{setKayaNoteOrder(order.id);setKayaNoteType("");setKayaNoteText("");}}>📝 Add Vendor / Shipping Update</button>:
                      <div style={{border:"1px solid rgba(52,211,153,.3)",borderRadius:9,padding:12,background:"rgba(16,185,129,.08)"}}>
                        <label style={{display:"block",fontSize:12,color:"#a7f3d0",fontWeight:800,marginBottom:6}}>Vendor / backorder status (required)</label>
                        <select className="inp inp-sel" style={{width:"100%",marginBottom:8}} value={kayaNoteType} disabled={kayaNoteSaving} onChange={e=>setKayaNoteType(isKayaUpdateStatus(e.target.value)?e.target.value:"")}><option value="">Choose update type</option>{Object.entries(KAYA_UPDATE_TYPES).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
                        <label style={{display:"block",fontSize:12,color:"#a7f3d0",fontWeight:800,marginBottom:6}}>Note for Jeremy (required)</label>
                        <textarea value={kayaNoteText} onChange={e=>setKayaNoteText(e.target.value)} maxLength={1500} rows={3} disabled={kayaNoteSaving} placeholder="Example: Vendor is shipping 7 boxes; 3 remain backordered until Friday. Include quantities and dates if known. No patient information." style={{width:"100%",padding:9,borderRadius:8,background:"#111827",color:"#f0f6ff",border:"1px solid #334155",marginBottom:8}}/>
                        <div style={{display:"flex",gap:8}}><button type="button" className="ordered-btn" style={{flex:1}} disabled={kayaNoteSaving||!kayaNoteType||!kayaNoteText.trim()} onClick={()=>saveKayaNote(order)}>{kayaNoteSaving?"Saving…":"Save Update & Notify Jeremy"}</button><button type="button" className="back-btn" style={{margin:0}} disabled={kayaNoteSaving} onClick={()=>setKayaNoteOrder(null)}>Cancel</button></div>
                      </div>}
                    </div>}
                    <div className="timeline-steps">
                      <div className={"step done"}>
                        ✓ Requested {formatDate(order.created_at)}
                      </div>
                      {order.confirmed_at && (
                        <div className="step done">
                          → {order.status === "BACKORDERED" ? "🔴 Backordered" : "✓ Ordered"} {formatTime(order.confirmed_at)}
                          {order.confirmed_by && <span style={{ color:"#64748b" }}> by {order.confirmed_by}</span>}
                        </div>
                      )}
                      {order.expected_delivery_date && order.status !== "RECEIVED" && (
                        <div className="step active">
                          📅 Expected: {formatDate(order.expected_delivery_date + "T00:00:00")}
                        </div>
                      )}
                      {order.received_at && (
                        <div className="step done">
                          ✓ Received {formatTime(order.received_at)}
                          {order.received_by && <span style={{ color:"#64748b" }}> by {order.received_by}</span>}
                        </div>
                      )}
                      {order.status === "CANCELLED" && order.cancelled_at && (
                        <div className="step done">
                          🚫 Canceled {formatTime(order.cancelled_at)}
                          {order.cancelled_by && <span style={{ color:"#64748b" }}> by {order.cancelled_by}</span>}
                        </div>
                      )}
                    </div>
                    {followUpId === order.id && (
                      <div style={{ marginTop:12, background:"rgba(168,85,247,0.08)", border:"1px solid rgba(168,85,247,0.25)", borderRadius:10, padding:12 }}>
                        <div style={{ fontSize:12, color:"#d8b4fe", fontWeight:800, marginBottom:6 }}>Send Kaya a follow-up about this item</div>
                        <textarea value={followUpNote} onChange={e=>setFollowUpNote(e.target.value.slice(0,500))} rows={3} placeholder="Can we please follow up on this item? We have not received it yet." style={{ width:"100%", borderRadius:8, border:"1px solid rgba(168,85,247,0.3)", background:"#111827", color:"#f0f6ff", padding:"9px 10px", fontSize:12, fontFamily:"inherit", outline:"none", resize:"vertical", marginBottom:8 }} />
                        <div style={{ display:"flex", gap:8 }}>
                          <button type="button" onClick={()=>sendFollowUp(order)} disabled={followUpSending || !followUpNote.trim()} style={{ flex:1, border:0, borderRadius:8, background:"#9d2235", color:"#fff", padding:"10px", fontWeight:800 }}>
                            {followUpSending ? "Sending…" : "✉️ Send to Kaya"}
                          </button>
                          <button type="button" onClick={()=>{setFollowUpId(null);setFollowUpNote("");}} disabled={followUpSending} style={{ border:"1px solid #1e3a5f", borderRadius:8, background:"#1e2d42", color:"#94a3b8", padding:"10px 14px", fontWeight:800 }}>Cancel</button>
                        </div>
                      </div>
                    )}
                    {["PENDING", "ORDERED", "BACKORDERED", "AWAITING"].includes(order.status) && (
                      <div className="order-actions">
                        {order.status === "PENDING" && (
                          <button
                            type="button"
                            className="ordered-btn"
                            disabled={updatingOrderId === order.id}
                            onClick={() => openMarkOrdered(order)}
                          >
                            {updatingOrderId === order.id ? "Saving…" : "✅ Mark Ordered"}
                          </button>
                        )}
                        {isKaya===false && !isAndrea && order.status === "PENDING" && (
                          <button
                            type="button"
                            className="cancel-order-btn"
                            disabled={updatingOrderId === order.id}
                            onClick={() => cancelPendingOrder(order)}
                          >
                            {updatingOrderId === order.id ? "Canceling…" : "🚫 Cancel Order & Notify Kaya"}
                          </button>
                        )}
                        {isKaya===false && !isAndrea && order.status !== "PENDING" && followUpId !== order.id && (
                          <button
                            type="button"
                            className="followup-btn"
                            disabled={updatingOrderId === order.id}
                            onClick={()=>{setFollowUpId(order.id);setFollowUpNote("Can we please follow up on this item? We have not received it yet.");}}
                          >
                            💬 Follow Up With Kaya
                          </button>
                        )}
                        {isKaya===false&&!isAndrea&&<button
                          type="button"
                          className="receive-btn"
                          disabled={updatingOrderId === order.id}
                          onClick={() => openAddToInventory(order)}
                        >
                          📦 Add to Inventory
                        </button>}
                        {isKaya===false&&!isAndrea&&<button
                          type="button"
                          className="received-only-btn"
                          disabled={updatingOrderId === order.id}
                          onClick={() => openReceivedOnly(order)}
                        >
                          {updatingOrderId === order.id ? "Saving…" : "✅ Received Only"}
                        </button>}
                        {isKaya===false&&!isAndrea&&<button type="button" className="issue-btn" disabled={issueSaving} onClick={()=>openIssue(order)}>⚠️ Move to Issues</button>}
                      </div>
                    )}
                    {isKaya===false && !isAndrea && order.status === "ISSUE" && (
                      <div className="order-actions">
                        {canReceiveIssue(order)&&<button type="button" className="receive-btn" style={{gridColumn:"1/-1"}} disabled={issueSaving} onClick={()=>openIssue(order)}>📦 Record Received Quantity</button>}
                         <button type="button" className="resolve-issue-btn" disabled={issueSaving} onClick={()=>resolveIssue(order)}>{issueSaving ? "Saving…" : "✓ Resolve / Move Back"}</button>
                      </div>
                    )}
                    {isKaya===false && !isAndrea && order.status === "RECEIVED" && (
                      <div className="order-actions" style={{gridTemplateColumns:"1fr"}}>
                        <button
                          type="button"
                          className="issue-btn"
                          onClick={()=>{
                            loadReceiptProblem(order);
                            setEditingReceiptOrder(order);
                          }}
                        >
                          {order.receipt_exception_type ? "✏️ Edit Receiving Record" : "📝 Add Receiving Problem"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
