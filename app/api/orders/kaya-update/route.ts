import { NextResponse } from "next/server";
import { Resend } from "resend";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ORDERING_EMAIL } from "@/lib/ordering-contact";
import { KAYA_UPDATE_TYPES,isKayaUpdateStatus } from "@/lib/kaya-order-update-types";
export async function POST(req:Request){
 try{
  const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if(!token)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});
  const {data:auth,error:authError}=await supabaseAdmin.auth.getUser(token);
  if(authError||!auth.user)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});
  if(auth.user.email?.trim().toLowerCase()!==ORDERING_EMAIL)return NextResponse.json({ok:false,error:"Only Kaya can post ordering updates."},{status:403});
  const {data:role,error:roleError}=await supabaseAdmin.from("app_user_roles").select("role").eq("user_id",auth.user.id).in("role",["admin","kaya"]).maybeSingle();
  if(roleError)throw roleError;if(!role)return NextResponse.json({ok:false,error:"Ordering access required"},{status:403});
  const body=await req.json().catch(()=>null);
  const id=typeof body?.order_id==="string"?body.order_id:"";
  const status=body?.update_status;
  const note=typeof body?.note==="string"?body.note.trim():"";
  if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)||!isKayaUpdateStatus(status)||!note||note.length>1500)return NextResponse.json({ok:false,error:"Choose an order and update type, and enter a note (up to 1,500 characters)."},{status:400});
  const {data:saved,error}=await supabaseAdmin.rpc("save_kaya_order_update",{p_order:id,p_update_status:status,p_note:note});
  if(error)throw error;
  if(!saved)return NextResponse.json({ok:false,error:"This order is no longer active. Refresh the list."},{status:409});
  let emailAccepted=false;
  try{
   const result=await new Resend(process.env.RESEND_API_KEY).emails.send({
    from:"Baxter ASC <orders@ascinventory.com>",to:["hogstud800@gmail.com"],
    subject:"Kaya update — "+String(saved.item_name||"Order item").replace(/[\r\n]/g," ")+" — "+KAYA_UPDATE_TYPES[status],
    text:["Kaya posted an order update.",String(saved.item_name||"Order item"),"Reference: "+(saved.reference_number||"—"),"PO: "+(saved.po_number||"—"),"Vendor update: "+KAYA_UPDATE_TYPES[status],note,"View order details and Kaya Updates: https://nextjs-with-supabase-gamma-rosy.vercel.app/order-history"].join("\n\n"),
   });
   emailAccepted=!result.error&&Boolean(result.data?.id);
  }catch{}
  return NextResponse.json({ok:true,update:saved,email_accepted:emailAccepted});
 }catch(e){return NextResponse.json({ok:false,error:e instanceof Error?e.message:"Could not save the update"},{status:500});}
}
