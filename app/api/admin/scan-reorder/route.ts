import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
export const dynamic = "force-dynamic";

async function handle(req: Request) {
  const respond = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control":"private, no-store" } });
  try {
    // Middleware authenticates the request and sets these headers.
    const id = req.headers.get("x-asc-user-id");
    if (!id || req.headers.get("x-asc-role") !== "admin" || req.headers.get("x-asc-user-email")?.trim().toLowerCase() !== "hogstud800@gmail.com") {
      return respond({ok:false,error:"Only the inventory owner can change automatic draft settings."},403);
    }
    const itemId = new URL(req.url).searchParams.get("item_id") ?? "";
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(itemId)) return respond({ok:false,error:"Invalid item."},400);
    const [item,setting] = await Promise.all([
      supabaseAdmin.from("items").select("unit,purchase_unit,units_per_box,is_box_item,is_active,low_level,par_level,price").eq("id",itemId).maybeSingle(),
      supabaseAdmin.from("scan_reorder_settings").select("enabled").eq("item_id",itemId).eq("draft_user_id",id).maybeSingle()
    ]);
    if (item.error || setting.error) throw item.error || setting.error;
    if (!item.data) return respond({ok:false,error:"Item not found."},404);
    const { unit,purchase_unit,units_per_box,is_box_item,is_active,low_level:low,par_level:par }=item.data;
    const normalizedUnit=String(unit??"").trim().toUpperCase();
    const boxUnit=["BX","BOX","BOXES"].includes(normalizedUnit);
    const eachUnit=["EA","EACH"].includes(normalizedUnit) && !is_box_item && ((units_per_box??1)<=1 || (purchase_unit==="BX" && units_per_box>1));
    const eligible=Boolean(is_active && (boxUnit || eachUnit) && Number.isInteger(low) && Number.isInteger(par) && low>=0 && par>low);
    let enabled=setting.data?.enabled===true;
    if (req.method==="POST") {
      const body=await req.json().catch(()=>null);
      if(body?.purchase_settings){
        const v=body.purchase_settings;
        const token=req.headers.get("authorization");
        if(!token)return respond({ok:false,error:"Sign in again."},401);
        const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
        const result=await db.rpc("asc_set_purchase_unit",{p_item:itemId,p_order_unit:v.order_unit,p_pack:v.pack,p_price:v.price,p_expected_unit:v.expected_unit,p_expected_purchase:v.expected_purchase,p_expected_pack:v.expected_pack,p_expected_price:v.expected_price});
        if(result.error)return respond({ok:false,error:result.error.message},409);
        return respond({ok:true,changed:result.data?.changed??false});
      }
      if (typeof body?.enabled!=="boolean") return respond({ok:false,error:"Choose On or Off."},400);
      if (body.enabled && !eligible) return respond({ok:false,error:"Save a valid Low and PAR for an active item counted and purchased in BX or EA first."},409);
      const result=await supabaseAdmin.from("scan_reorder_settings").upsert({item_id:itemId,draft_user_id:id,enabled:body.enabled},{onConflict:"item_id"}).select("enabled").single();
      if(result.error)throw result.error;
      enabled=result.data.enabled;
    }
    return respond({ok:true,enabled,eligible,low,par,purchase_pack_size:purchase_unit==="BX"?units_per_box:null,unit,purchase_unit,units_per_box,is_box_item,price:item.data.price});
  } catch {
    return respond({ok:false,error:"Auto-add settings are unavailable. No inventory quantities were edited."},503);
  }
}
export const GET = handle;
export const POST = handle;
