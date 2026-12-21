import {NextResponse} from "next/server";
import {Resend} from "resend";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {ORDERING_EMAIL} from "@/lib/ordering-contact";
import {PENDING_ORDER_REMINDER_NOTE} from "@/lib/pending-order-reminder";
const SUBJECT="Delivery Follow-Up Reminder";
type Row={id:string;item_name:string;reference_number:string|null;vendor:string|null;unit:string|null;qty_requested:number;qty_actual_ordered:number|null;qty_actual_received:number|null;status:string;last_follow_up_at:string|null;last_follow_up_note:string|null;last_follow_up_reminder_at:string|null};
export async function POST(req:Request){
 try{
  const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if(!token)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});
  const {data:auth,error:authError}=await supabaseAdmin.auth.getUser(token);
  if(authError||!auth.user)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});
  if(auth.user.email?.trim().toLowerCase()===ORDERING_EMAIL)return NextResponse.json({ok:false,error:"Only requesting staff can send reminders."},{status:403});
  const {data:role,error:roleError}=await supabaseAdmin.from("app_user_roles").select("role").eq("user_id",auth.user.id).in("role",["admin","staff","preop"]).maybeSingle();
  if(roleError)throw roleError;if(!role)return NextResponse.json({ok:false,error:"Staff access required"},{status:403});
  const body=await req.json().catch(()=>null);
  const ids:string[]=Array.isArray(body?.order_ids)?[...new Set<string>(body.order_ids)]:[];
  if(!ids.length||ids.length>500||ids.some(id=>typeof id!=="string"||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))return NextResponse.json({ok:false,error:"Select valid follow-up orders."},{status:400});
  const recentSince=new Date(Date.now()-60000).toISOString();
  const {data:recent,error:recentError}=await supabaseAdmin.from("kaya_messages").select("id").eq("sender_user_id",auth.user.id).eq("subject",SUBJECT).gte("created_at",recentSince).limit(1).maybeSingle();
  if(recentError)throw recentError;
  if(recent)return NextResponse.json({ok:false,error:"A follow-up reminder was just sent. Please wait one minute."},{status:429});
  const rows:Row[]=[];
  for(let i=0;i<ids.length;i+=50){
   const {data,error}=await supabaseAdmin.from("order_requests").select("id,item_name,reference_number,vendor,unit,qty_requested,qty_actual_ordered,qty_actual_received,status,last_follow_up_at,last_follow_up_note,last_follow_up_reminder_at").in("id",ids.slice(i,i+50)).in("status",["ORDERED","BACKORDERED","AWAITING"]);
   if(error)throw error;rows.push(...(data||[]) as Row[]);
  }
  const eligible=rows.filter(o=>o.last_follow_up_at&&o.last_follow_up_note?.trim()&&o.last_follow_up_note!==PENDING_ORDER_REMINDER_NOTE&&(o.qty_actual_received??0)<(o.qty_actual_ordered??o.qty_requested)&&(!o.last_follow_up_reminder_at||Date.parse(o.last_follow_up_reminder_at)<Date.parse(recentSince)));
  if(!eligible.length)return NextResponse.json({ok:false,error:"No outstanding follow-ups selected (or they were reminded within the last minute). Refresh the list."},{status:409});
  const sender=(typeof auth.user.user_metadata?.full_name==="string"&&auth.user.user_metadata.full_name.trim())||auth.user.email||"ASC Staff";
  const lines=eligible.map(o=>o.item_name+" — Ref "+(o.reference_number||"—")+" — "+((o.qty_actual_ordered??o.qty_requested)-(o.qty_actual_received??0))+" "+(o.unit||"")+" outstanding — "+(o.vendor||"No vendor")+"\nOriginal follow-up: "+o.last_follow_up_note);
  const message=["Please provide an updated shipping/backorder status for these outstanding follow-ups:",...lines,"Open Order History > Needs Follow-Up to post an update: https://nextjs-with-supabase-gamma-rosy.vercel.app/order-history","Sent by "+sender].join("\n\n");
  const {data:email,error:emailError}=await new Resend(process.env.RESEND_API_KEY).emails.send({from:"Baxter ASC <orders@ascinventory.com>",to:[ORDERING_EMAIL],subject:SUBJECT+" — "+eligible.length+" item(s) — Baxter ASC",text:message});
  if(emailError||!email?.id)return NextResponse.json({ok:false,error:"Kaya's reminder email was not accepted. Please try again."},{status:502});
  const sentAt=new Date().toISOString();
  const {error:logError}=await supabaseAdmin.from("kaya_messages").insert({sender_user_id:auth.user.id,sender_name:sender,sender_email:auth.user.email,subject:SUBJECT,message,delivery_status:"SENT",provider_message_id:email.id});
  const updates=await Promise.all(eligible.map(o=>supabaseAdmin.from("order_requests").update({last_follow_up_reminder_at:sentAt,last_follow_up_reminder_by:sender}).eq("id",o.id).eq("last_follow_up_at",o.last_follow_up_at!)));
  return NextResponse.json({ok:true,count:eligible.length,order_ids:eligible.map(o=>o.id),sent_at:sentAt,sent_by:sender,warning:logError||updates.some(r=>r.error)?"Email accepted, but part of the reminder history could not be saved.":null});
 }catch(e){return NextResponse.json({ok:false,error:e instanceof Error?e.message:"Could not send the reminder"},{status:500});}
}
