import {NextResponse} from "next/server";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {ORDERING_EMAIL} from "@/lib/ordering-contact";
export const dynamic="force-dynamic";
export const maxDuration=30;
type Item={item_name:string;reference_number:string|null;vendor:string|null;unit:string|null;qty_requested:number;purchase_pack_size?:number|null;notes:string|null;item_note:string|null};
type Batch={id:string;reason:string;items:Item[]};
const app="https://nextjs-with-supabase-gamma-rosy.vercel.app";
const esc=(v:unknown)=>String(v??"—").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
export async function POST(req:Request){
 const token=req.headers.get("authorization")?.match(/^Bearer ([0-9a-f-]{72})$/i)?.[1];
 if(!token)return NextResponse.json({ok:false,error:"Unauthorized"},{status:401});
 // Refuse to create requests unless the production email sender is configured.
 if(!process.env.RESEND_API_KEY)return NextResponse.json({ok:false,error:"Email sender unavailable"},{status:503});
 const {data,error}=await supabaseAdmin.rpc("asc_auto_submit_claim",{p_token:token});
 if(error)return NextResponse.json({ok:false,error:error.code==="42501"?"Unauthorized":"Worker unavailable"},{status:error.code==="42501"?401:503});
 if(!data)return NextResponse.json({ok:true,batch:false});
 const batch=data as Batch;
 let emailId:string|null=null;let failure:string|null=null;
 try{
   const subject="Automatic Supply Order Request — "+batch.items.length+" item(s) — Baxter ASC";
   const qtyLabel=(i:Item)=>i.purchase_pack_size?`${i.qty_requested/i.purchase_pack_size} BX (${i.qty_requested} EA)`:`${i.qty_requested} ${i.unit||""}`;
   const rows=batch.items.map(i=>"<tr><td>"+esc(i.item_name)+(i.item_note?"<br/><strong>Item info:</strong> "+esc(i.item_note):"")+(i.notes?"<br/><strong>Order note:</strong> "+esc(i.notes):"")+"</td><td>"+esc(i.reference_number)+"</td><td>"+esc(i.vendor)+"</td><td>"+esc(qtyLabel(i))+"</td></tr>").join("");
   const html="<div style='font-family:Arial,sans-serif;color:#1e293b'><h2>Baxter ASC — Automatic order request</h2><p>"+esc(batch.reason)+". These requests are saved as Pending. Kaya, please review and place the actual orders.</p><table border='1' cellpadding='8' cellspacing='0' style='border-collapse:collapse'><thead><tr><th>Item</th><th>Reference</th><th>Vendor</th><th>Quantity</th></tr></thead><tbody>"+rows+"</tbody></table><p><a href='"+app+"/kaya'>Open Kaya ordering</a> · <a href='"+app+"/order-history'>Order history</a></p><p>Jeremy received a copy. No vendor purchase was placed automatically.</p></div>";
   const text=["Baxter ASC — Automatic order request",batch.reason,"Pending purchasing review:",...batch.items.map(i=>i.item_name+" | Ref "+(i.reference_number||"—")+" | "+qtyLabel(i)+(i.item_note?" | Item info: "+i.item_note:"")+(i.notes?" | Note: "+i.notes:"")),app+"/kaya","No vendor purchase was placed automatically."].join("\n");
   const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"asc-auto-submit/"+batch.id},body:JSON.stringify({from:"Baxter ASC <orders@ascinventory.com>",to:[ORDERING_EMAIL],cc:["hogstud800@gmail.com"],subject,text,html}),signal:AbortSignal.timeout(15000)});
   const result=await response.json().catch(()=>null);
   if(!response.ok||typeof result?.id!=="string")throw new Error("Email provider returned HTTP "+response.status+". Retrying automatically.");
   emailId=result.id;
 }catch(e){failure=e instanceof Error?e.message:"Email temporarily unavailable.";}
 const result=await supabaseAdmin.rpc("asc_auto_submit_finish",{p_token:token,p_id:batch.id,p_email_id:emailId,p_error:failure});
 if(result.error)return NextResponse.json({ok:false,error:"Delivery status could not be saved. Will retry with the same email key."},{status:503});
 return NextResponse.json({ok:!!emailId,batch:true,count:batch.items.length},{status:emailId?200:503});
}
