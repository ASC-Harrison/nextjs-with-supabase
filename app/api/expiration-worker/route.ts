import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { supabaseAdmin as db } from "@/lib/supabaseAdmin";
export const dynamic="force-dynamic";
export const maxDuration=60;
const owner="da4f9bb6-b8b9-462c-a354-74e28bc6e972";
const unit=(u:unknown)=>["BX","BOX","BOXES"].includes(String(u).trim().toUpperCase())?"BX":"EA";
function chicagoDate(){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts();return ["year","month","day"].map(k=>parts.find(p=>p.type===k)?.value).join("-");}
type Lot={id:string;expires_on:string;remaining:number;lot:string|null;items:unknown;storage_areas:unknown};
type Delivery={subscription_id:string;lot_id:string;expires_on:string;stage:string};
function related(v:unknown):Record<string,unknown>{return (Array.isArray(v)?v[0]:v) as Record<string,unknown>||{};}
export async function GET(req:Request){
 const token=process.env.CRON_SECRET;
 const actual=Buffer.from(req.headers.get("authorization")||"");
 const expected=Buffer.from("Bearer "+(token||""));
 if(!token||actual.length!==expected.length||!timingSafeEqual(actual,expected))return NextResponse.json({ok:false},{status:401});
 try{
  const today=chicagoDate(),limit=new Date(Date.parse(today)+90*86400000).toISOString().slice(0,10);
  const role=await db.from("app_user_roles").select("role").eq("user_id",owner).eq("role","admin").maybeSingle();
  if(role.error||!role.data)throw new Error("Owner role unavailable");
  const subs=await db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id",owner);
  if(subs.error)throw subs.error;
  const lots:Lot[]=[];
  for(let from=0;;from+=500){
   const r=await db.from("asc_lot_stock").select("id,expires_on,remaining,lot,items!inner(name,unit,is_active),storage_areas!inner(name,active)").eq("items.is_active",true).eq("storage_areas.active",true).gt("remaining",0).is("invalidated_at",null).lte("expires_on",limit).order("expires_on").order("id").range(from,from+499);
   if(r.error)throw r.error;
   lots.push(...(r.data as unknown as Lot[]));if(r.data.length<500)break;
  }
  const due=lots.map(l=>{const days=Math.round((Date.parse(l.expires_on)-Date.parse(today))/86400000);return {...l,days,stage:days<=0?"expired":days<=7?"7":days<=30?"30":days<=60?"60":"90"};});
  const custom:{id:string;name:string;expires_on:string;days:number;stage:string}[]=[];
  for(let from=0;;from+=500){const r=await db.from("asc_custom_boxes").select("id,name,expires_on").eq("status","READY").lte("expires_on",limit).order("expires_on").order("id").range(from,from+499);if(r.error)throw r.error;for(const b of r.data){const days=Math.round((Date.parse(b.expires_on)-Date.parse(today))/86400000);custom.push({...b,days,stage:days<=0?"expired":days<=7?"7":days<=30?"30":days<=60?"60":"90"});}if(r.data.length<500)break;}
  if((!due.length&&!custom.length)||!subs.data.length)return NextResponse.json({ok:true,due:due.length,custom_due:custom.length,devices:subs.data.length,sent:0});
  const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,privateKey=process.env.VAPID_PRIVATE_KEY,subject=process.env.VAPID_SUBJECT||"mailto:hogstud800@gmail.com";
  if(!publicKey||!privateKey)throw new Error("Push credentials missing");
  let sent=0,failed=0;
  for(const sub of subs.data){
   const delivered=new Set<string>();
   for(let from=0;;from+=500){
    const r=await db.from("asc_expiration_alert_deliveries").select("lot_id,expires_on,stage").eq("subscription_id",sub.id).order("lot_id").order("expires_on").order("stage").range(from,from+499);
    if(r.error)throw r.error;for(const x of r.data)delivered.add(x.lot_id+"|"+x.expires_on+"|"+x.stage);if(r.data.length<500)break;
   }
   const fresh=due.filter(x=>!delivered.has(x.id+"|"+x.expires_on+"|"+x.stage));
   if(fresh.length){
   const first=fresh[0],item=related(first.items),area=related(first.storage_areas);
   const dateText=first.days<0?"expired":first.days===0?"expires today":first.days+" days left";
   const body=(String(item.name||"Supply")+" · "+first.remaining+" "+unit(item.unit)+" · "+dateText+" · "+String(area.name||"")).slice(0,220)+(fresh.length>1?" · +"+(fresh.length-1)+" more lot(s)":"")+". Review expiration list.";
   try{
    await webpush.sendNotification({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}},JSON.stringify({title:fresh.some(x=>x.days<=0)?"ASC Inventory: expiration action needed":"ASC Inventory: expires within "+first.stage+" days",body,url:"/supply-scan?expiration=1#expiration-stock",tag:"asc-expiration-alert"}),{vapidDetails:{subject,publicKey,privateKey},TTL:86400,timeout:5000});
    // Record only successful push deliveries; failures retry on the next daily run.
    const deliveries:Delivery[]=fresh.map(x=>({subscription_id:sub.id,lot_id:x.id,expires_on:x.expires_on,stage:x.stage}));
    for(let j=0;j<deliveries.length;j+=500){const r=await db.from("asc_expiration_alert_deliveries").upsert(deliveries.slice(j,j+500),{onConflict:"subscription_id,lot_id,expires_on,stage",ignoreDuplicates:true});if(r.error)throw r.error;}
    sent++;
   }catch(e){failed++;const code=(e as {statusCode?:number}).statusCode;if(code===404||code===410){await db.from("push_subscriptions").delete().eq("id",sub.id).eq("user_id",owner);}else console.error("Expiration push delivery failed",code||"delivery or recording error");}
   }
   if(custom.length){
    const previous=new Set<string>();
    for(let from=0;;from+=500){const r=await db.from("asc_custom_box_alert_deliveries").select("box_id,expires_on,stage").eq("subscription_id",sub.id).order("box_id").order("expires_on").order("stage").range(from,from+499);if(r.error)throw r.error;for(const x of r.data)previous.add(x.box_id+"|"+x.expires_on+"|"+x.stage);if(r.data.length<500)break;}
    const newBoxes=custom.filter(b=>!previous.has(b.id+"|"+b.expires_on+"|"+b.stage));
    if(newBoxes.length){
     const first=newBoxes[0],text=first.days<0?"expired":first.days===0?"expires today":first.days+" days left";
     try{
      await webpush.sendNotification({endpoint:sub.endpoint,keys:{p256dh:sub.p256dh,auth:sub.auth}},JSON.stringify({title:"ASC Inventory: custom box expiration",body:(first.name+" · "+text).slice(0,200)+(newBoxes.length>1?" · +"+(newBoxes.length-1)+" more box(es)":""),url:"/custom-boxes",tag:"asc-custom-box-expiration"}),{vapidDetails:{subject,publicKey,privateKey},TTL:86400,timeout:5000});
      for(let j=0;j<newBoxes.length;j+=500){const r=await db.from("asc_custom_box_alert_deliveries").upsert(newBoxes.slice(j,j+500).map(b=>({subscription_id:sub.id,box_id:b.id,expires_on:b.expires_on,stage:b.stage})),{onConflict:"subscription_id,box_id,expires_on,stage",ignoreDuplicates:true});if(r.error)throw r.error;}
      sent++;
     }catch(e){failed++;const code=(e as {statusCode?:number}).statusCode;if(code===404||code===410)await db.from("push_subscriptions").delete().eq("id",sub.id).eq("user_id",owner);else console.error("Custom box expiration push failed",code||"delivery error");}
    }
   }
  }
  return NextResponse.json({ok:failed===0,due:due.length,custom_due:custom.length,sent,failed},{status:failed?503:200});
 }catch(e){console.error("Expiration worker failed",e instanceof Error?e.message:"database error");return NextResponse.json({ok:false,error:"Expiration check unavailable"},{status:503});}
}
