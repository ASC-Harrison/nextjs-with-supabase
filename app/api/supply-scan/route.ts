import {NextResponse} from "next/server";
import {createClient} from "@supabase/supabase-js";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {parseSupplyBarcode} from "@/lib/supply-barcode";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
const countUnit=(u:unknown)=>["each","ea"].includes(String(u).trim().toLowerCase())?"EA":["box","boxes","bx"].includes(String(u).trim().toLowerCase())?"BX":null;
const ITEM="id,name,reference_number,unit,purchase_unit,units_per_box";
export async function POST(req:Request){
 try{
  const role=req.headers.get("x-asc-role");const uid=req.headers.get("x-asc-user-id");const token=req.headers.get("authorization");
  if(!uid||!token||!role||!["admin","staff","preop"].includes(role))return reply({ok:false,error:"Staff access required"},403);
  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
  const body=await req.json();const action=body.action;
  if(action==="init"){
   const areas=await supabaseAdmin.from("storage_areas").select("id,name,is_main").eq("active",true).order("name");
   if(areas.error)throw areas.error;
   let historyQuery=supabaseAdmin.from("asc_scan_events").select("id,mode,qty,count_unit,lot,serial,expires_on,created_at,undone_at,actor_name,destination_area_id,items(name,reference_number,unit),storage_areas!asc_scan_events_area_id_fkey(name),destination:storage_areas!asc_scan_events_destination_area_id_fkey(name)").order("created_at",{ascending:false}).limit(30);
   if(role!=="admin")historyQuery=historyQuery.eq("actor_id",uid);
   const history=await historyQuery;if(history.error)throw history.error;
   const lots=role==="admin"?await supabaseAdmin.from("asc_lot_stock").select("id,item_id,area_id,lot,serial,expires_on,remaining,invalidated_at,items(name,reference_number,unit),storage_areas(name)").gt("remaining",0).is("invalidated_at",null).order("expires_on",{ascending:true,nullsFirst:false}).limit(200):{data:[],error:null};
   if(lots.error)throw lots.error;
   const review=role==="admin"?await supabaseAdmin.from("asc_lot_stock").select("id,item_id,area_id,lot,serial,expires_on,remaining,invalidated_at,items(name,reference_number,unit),storage_areas(name)").not("invalidated_at","is",null).gt("remaining",0).order("invalidated_at",{ascending:false}).limit(50):{data:[],error:null};if(review.error)throw review.error;
   return reply({ok:true,areas:areas.data,history:history.data,lots:lots.data,review:review.data,admin:role==="admin"});
  }
  if(action==="lot-search"){
   if(role!=="admin")return reply({ok:false,error:"Administrator access required"},403);
   const q=String(body.query||"").trim().slice(0,120).replace(/[%_]/g,"");
   if(q.length<2)return reply({ok:false,error:"Enter at least two characters of a lot, product, reference or date."},400);
   const select="id,item_id,area_id,lot,serial,expires_on,remaining,initial_qty,invalidated_at,items(name,reference_number,unit),storage_areas(name)";
   const [names,refs,lotMatches,serialMatches,dateMatches,holdMatches]=await Promise.all([
    supabaseAdmin.from("items").select(ITEM).ilike("name","%"+q+"%").limit(100),
    supabaseAdmin.from("items").select(ITEM).ilike("reference_number","%"+q+"%").limit(100),
    supabaseAdmin.from("asc_lot_stock").select(select).ilike("lot","%"+q+"%").limit(200),
    supabaseAdmin.from("asc_lot_stock").select(select).ilike("serial","%"+q+"%").limit(200),
    /^\d{4}-\d{2}-\d{2}$/.test(q)?supabaseAdmin.from("asc_lot_stock").select(select).eq("expires_on",q).limit(200):Promise.resolve({data:[],error:null}),
    supabaseAdmin.from("asc_lot_holds").select("id,item_id,lot,reason,held_at,released_at").ilike("lot","%"+q+"%").limit(200)
   ]);
   if([names,refs,lotMatches,serialMatches,dateMatches,holdMatches].some(x=>x.error))throw new Error("Lot search unavailable");
   const itemMatches=[...new Map([...(names.data||[]),...(refs.data||[])].map(x=>[x.id,x])).values()];
   const exactLots=[...(lotMatches.data||[]),...(serialMatches.data||[]),...(dateMatches.data||[])];
   const ids=[...new Set([...itemMatches.map(x=>x.id),...exactLots.map(x=>x.item_id),...(holdMatches.data||[]).map(x=>x.item_id)])];
   if(ids.length>100)return reply({ok:false,error:"Too many products match; enter a more specific lot or reference."},400);
   if(!ids.length)return reply({ok:true,lots:[],holds:[],items:[],locations:[],history:[],custom:[]});
   const [products,allLots,holds,places,history,components]=await Promise.all([
    supabaseAdmin.from("items").select(ITEM).in("id",ids),
    supabaseAdmin.from("asc_lot_stock").select(select).in("item_id",ids).order("created_at",{ascending:false}).limit(1000),
    supabaseAdmin.from("asc_lot_holds").select("id,item_id,lot,reason,held_at,released_at,release_reason").in("item_id",ids).order("held_at",{ascending:false}).limit(500),
    supabaseAdmin.from("storage_inventory").select("item_id,storage_area_id,on_hand,storage_areas(name)").in("item_id",ids).gt("on_hand",0).limit(1000),
    supabaseAdmin.from("asc_scan_events").select("id,item_id,mode,qty,count_unit,lot,serial,expires_on,created_at,undone_at,actor_name,storage_areas!asc_scan_events_area_id_fkey(name),destination:storage_areas!asc_scan_events_destination_area_id_fkey(name)").in("item_id",ids).order("created_at",{ascending:false}).limit(100),
    supabaseAdmin.from("asc_custom_box_components").select("box_id,item_id,lot,serial,qty,unit,expires_on,asc_custom_boxes!inner(name,status,area_id)").in("item_id",ids).eq("asc_custom_boxes.status","READY").limit(500)
   ]);
   if([products,allLots,holds,places,history,components].some(x=>x.error))throw new Error("Lot details unavailable");
   const matched=[...new Map([...exactLots,...(allLots.data||[]).filter(x=>itemMatches.some(y=>y.id===x.item_id))].map(x=>[x.id,x])).values()];
   const locations=(places.data||[]).map(x=>({...x,unverified:Math.max(0,x.on_hand-(allLots.data||[]).filter(y=>y.item_id===x.item_id&&y.area_id===x.storage_area_id&&!y.invalidated_at).reduce((n,y)=>n+y.remaining,0))}));
   return reply({ok:true,lots:matched,holds:holds.data,items:products.data,locations,history:history.data,custom:components.data,limited:(allLots.data||[]).length===1000||(places.data||[]).length===1000||(holds.data||[]).length===500||(components.data||[]).length===500||exactLots.length>=200});
  }
  if(action==="lot-hold"){
   if(role!=="admin")return reply({ok:false,error:"Administrator access required"},403);
   const r=await db.rpc("asc_manage_lot_hold",{p_item:body.item||null,p_lot:body.lot||null,p_reason:body.reason,p_release:body.release||null});if(r.error)return reply({ok:false,error:r.error.message},409);return reply({ok:true,id:r.data});
  }
  if(action==="search"){
   if(role!=="admin")return reply({ok:false,error:"Administrator access required"},403);
   const q=String(body.query||"").trim().slice(0,100).replace(/[%_]/g,"");
   if(q.length<2)return reply({ok:true,items:[]});
   const [a,b]=await Promise.all([supabaseAdmin.from("items").select(ITEM).eq("is_active",true).ilike("reference_number","%"+q+"%").limit(20),supabaseAdmin.from("items").select(ITEM).eq("is_active",true).ilike("name","%"+q+"%").limit(20)]);
   if(a.error||b.error)throw new Error("Search unavailable");
   return reply({ok:true,items:[...new Map([...(a.data??[]),...(b.data??[])].filter(i=>countUnit(i.unit)!==null).map(i=>[i.id,i])).values()]});
  }
  if(action==="undo"){
   const r=await db.rpc("asc_undo_supply_use",{p_event:body.event});if(r.error)return reply({ok:false,error:r.error.message},409);return reply({ok:true,event:r.data});
  }
  const decoded=parseSupplyBarcode(String(body.raw||""));
  if(action==="link"){
   if(role!=="admin")return reply({ok:false,error:"Administrator access required"},403);
   const r=await db.rpc("asc_link_supply_barcode",{p_code:decoded.code,p_item:body.item,p_units:body.units});if(r.error)return reply({ok:false,error:r.error.message},409);return reply({ok:true,decoded});
  }
  if(action==="lookup"){
   const m=await supabaseAdmin.from("asc_scan_codes").select("item_id,units_per_scan,count_unit").eq("code",decoded.code).maybeSingle();if(m.error)throw m.error;
   if(!m.data)return reply({ok:true,decoded,mapping:null});
   const [i,s,o]=await Promise.all([supabaseAdmin.from("items").select(ITEM).eq("id",m.data.item_id).eq("is_active",true).maybeSingle(),supabaseAdmin.from("storage_inventory").select("storage_area_id,on_hand").eq("item_id",m.data.item_id).gt("on_hand",0),role==="admin"?supabaseAdmin.from("order_requests").select("id,item_name,reference_number,po_number,status,confirmed_at,unit,qty_requested,qty_actual_ordered,qty_actual_received").eq("item_id",m.data.item_id).in("status",["ORDERED","AWAITING","BACKORDERED"]):Promise.resolve({data:[],error:null})]);
   if(i.error||s.error||o.error||!i.data)throw new Error("Linked product is unavailable");
   if(!m.data.count_unit||m.data.count_unit!==countUnit(i.data.unit))return reply({ok:false,error:"Inventory count unit changed. Ask an administrator to review the barcode mapping."},409);
   const orders=(o.data??[]).filter(x=>countUnit(x.unit)===countUnit(i.data!.unit)&&(x.qty_actual_ordered??x.qty_requested)>(x.qty_actual_received??0));
   const l=await supabaseAdmin.from("asc_lot_stock").select("id,area_id,lot,serial,expires_on,remaining,invalidated_at").eq("item_id",m.data.item_id).gt("remaining",0).is("invalidated_at",null).order("expires_on",{ascending:true,nullsFirst:false});if(l.error)throw l.error;
   const holds=await supabaseAdmin.from("asc_lot_holds").select("id,lot,reason").eq("item_id",m.data.item_id).is("released_at",null);if(holds.error)throw holds.error;
   return reply({ok:true,decoded,mapping:m.data,item:i.data,stock:s.data,orders,lots:l.data,holds:holds.data});
  }
  if(action==="transfer"){
   const lot=decoded.lot||String(body.lot||"").trim()||null,serial=decoded.serial||String(body.serial||"").trim()||null,expires=decoded.expiry||String(body.expiry||"").trim()||null;
   if(expires&&!/^\d{4}-\d{2}-\d{2}$/.test(expires))return reply({ok:false,error:"Enter a valid expiration date."},400);
   const r=await db.rpc("asc_transfer_verified_lot",{p_event:body.event,p_code:decoded.code,p_lot_id:body.source_lot,p_dest:body.destination,p_packages:body.packages,p_lot:lot,p_serial:serial,p_expiry:expires});
   if(r.error)return reply({ok:false,error:r.error.message},409);return reply({ok:true,event:r.data});
  }
  if(action==="commit"){
   const lot=decoded.lot||String(body.lot||"").trim()||null,serial=decoded.serial||String(body.serial||"").trim()||null,expires=decoded.expiry||String(body.expiry||"").trim()||null;
   if(expires&&!/^\d{4}-\d{2}-\d{2}$/.test(expires))return reply({ok:false,error:"Enter a valid expiration date."},400);
   const r=await db.rpc("asc_commit_supply_scan",{p_event:body.event,p_code:decoded.code,p_mode:body.mode,p_packages:body.packages,p_area:body.area||null,p_order:body.order||null,p_lot:lot,p_serial:serial,p_expiry:expires});
   if(r.error)return reply({ok:false,error:r.error.message},409);return reply({ok:true,event:r.data});
  }
  return reply({ok:false,error:"Invalid action"},400);
 }catch(e){return reply({ok:false,error:e instanceof Error?e.message:"Scanner unavailable"},400);}
}
