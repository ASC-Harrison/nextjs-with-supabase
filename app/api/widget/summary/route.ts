import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
export async function GET(req:Request){
 const key=req.headers.get("authorization")?.match(/^Bearer (ascw_[a-f0-9]{64})$/)?.[1];
 if(!key)return NextResponse.json({ok:false,error:"Widget key required"},{status:401,headers});
 const {data,error}=await supabaseAdmin.rpc("asc_widget_summary",{p_hash:createHash("sha256").update(key).digest("hex")});
 if(error)return NextResponse.json({ok:false,error:"Summary unavailable"},{status:503,headers});
 if(!data)return NextResponse.json({ok:false,error:"Widget key invalid or expired"},{status:401,headers});
 return NextResponse.json({ok:true,...data},{headers});
}
