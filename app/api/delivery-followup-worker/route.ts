import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ORDERING_EMAIL } from "@/lib/ordering-contact";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Item = { id: string; item_name: string; reference_number: string | null; vendor: string | null; po_number: string | null; outstanding: number; unit: string | null; confirmed_at: string; expected_delivery_date: string | null; reminder: boolean; partial_delivery?: boolean; received?: number; ordered?: number };
type Batch = { id: string; items: Item[] };
const app = "https://nextjs-with-supabase-gamma-rosy.vercel.app";
const day = (value: string) => new Date(value).toLocaleDateString("en-US", {timeZone:"America/Chicago"});

export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([0-9a-f-]{72})$/i)?.[1];
  if (!token) return NextResponse.json({ok:false,error:"Unauthorized"}, {status:401});
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ok:false,error:"Email sender unavailable"}, {status:503});
  const {data,error} = await supabaseAdmin.rpc("asc_delivery_followup_claim", {p_token:token});
  if (error) return NextResponse.json({ok:false,error:error.code==="42501"?"Unauthorized":"Worker unavailable"}, {status:error.code==="42501"?401:503});
  if (!data) return NextResponse.json({ok:true,batch:false});
  const batch = data as Batch;
  let emailId: string|null = null;
  let failure: string|null = null;
  try {
    const text = [
      "Hi Kaya,",
      "These supply orders have newly reported partial deliveries or have gone at least five weekdays without delivery or an update. Please check their current status.",
      ...batch.items.map(item => [
        item.item_name + (item.partial_delivery ? " (partial delivery — missing quantity)" : item.reminder ? " (reminder — awaiting response)" : " (new automatic follow-up)"),
        "Reference: " + (item.reference_number || "—") + " | PO: " + (item.po_number || "—") + " | Vendor: " + (item.vendor || "—"),
        "Ordered: " + day(item.confirmed_at) + " | Still outstanding: " + item.outstanding + " " + (item.unit || ""),
        ...(item.partial_delivery && item.ordered!=null && item.received!=null ? ["Received: "+item.received+" of "+item.ordered+" "+(item.unit||"")] : []),
        ...(item.expected_delivery_date ? ["Previous expected date: " + item.expected_delivery_date] : []),
      ].join("\n")),
      "Please open Order History > Partial Deliveries or Needs Follow-Up and add a vendor/shipping update with the outstanding quantity, status, and estimated delivery date. These are follow-ups, not new purchase orders.",
      app + "/order-history",
      "Thank you! — ASC Inventory automatic follow-up"
    ].join("\n\n");
    const response = await fetch("https://api.resend.com/emails", {
      method:"POST",
      headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"asc-delivery-followup/"+batch.id},
      body:JSON.stringify({from:"Baxter ASC <orders@ascinventory.com>",to:[ORDERING_EMAIL],subject:"Automatic Delivery Follow-Up — "+batch.items.length+" item(s) — Baxter ASC",text}),
      signal:AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(()=>null);
    if (!response.ok || typeof result?.id !== "string") throw new Error("Email provider HTTP "+response.status);
    emailId=result.id;
  } catch(e) { failure=e instanceof Error?e.message:"Email temporarily unavailable"; }
  const finished=await supabaseAdmin.rpc("asc_delivery_followup_finish",{p_token:token,p_id:batch.id,p_email_id:emailId,p_error:failure});
  if(finished.error) return NextResponse.json({ok:false,error:"Delivery status could not be saved; retry uses same email key."},{status:503});
  return NextResponse.json({ok:!!emailId,batch:true,count:batch.items.length},{status:emailId?200:503});
}
