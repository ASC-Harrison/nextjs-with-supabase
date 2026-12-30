import {NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
import {supabaseAdmin as adminDb} from "@/lib/supabaseAdmin";
export const dynamic="force-dynamic";
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"private,no-store"}});
export async function POST(req:Request){
 try{
  const role=req.headers.get("x-asc-role"),token=req.headers.get("authorization");
  if(!req.headers.get("x-asc-user-id")||!token||!role||!["admin","staff","preop"].includes(role))return reply({ok:false,error:"Staff access required"},403);
  const isAdmin=role==="admin";
  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const body=await req.json();
  if(body.action==="list"){
   const [boxes,areas,lots]=await Promise.all([
    db.from("asc_custom_boxes").select("id,name,area_id,expires_on,status,created_at,closed_at,closed_reason,asc_custom_box_components(item_name,unit,qty,lot,serial,expires_on,source_area_id)").order("created_at",{ascending:false}).limit(250),
    adminDb.from("storage_areas").select("id,name,is_main").eq("active",true).order("name"),
    isAdmin?adminDb.from("asc_lot_stock").select("id,area_id,lot,serial,expires_on,remaining,items!inner(name,reference_number,unit,is_active)").eq("items.is_active",true).gt("remaining",0).is("invalidated_at",null).not("expires_on","is",null).order("expires_on").limit(500):Promise.resolve({data:[],error:null})
   ]);
   if(boxes.error||areas.error||lots.error)throw new Error("Unable to load the custom box list");
   return reply({ok:true,boxes:boxes.data,areas:areas.data,lots:lots.data,admin:isAdmin});
  }
  if(body.action==="build"){
   if(!isAdmin)return reply({ok:false,error:"Administrator access required"},403);
   const r=await db.rpc("asc_make_custom_box",{p_id:body.id,p_name:body.name,p_area:body.area,p_components:body.components});
   if(r.error)return reply({ok:false,error:r.error.message},409);
   return reply({ok:true,id:r.data});
  }
  if(body.action==="close"){
   const r=await db.rpc("asc_close_custom_box",{p_id:body.id,p_action:body.status,p_reason:body.reason||null});
   if(r.error)return reply({ok:false,error:r.error.message},409);
   return reply({ok:true,id:r.data});
  }
  return reply({ok:false,error:"Invalid request"},400);
 }catch(e){return reply({ok:false,error:e instanceof Error?e.message:"Custom box request failed"},400);}
}
