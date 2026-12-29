import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
async function owner(req:Request){
 const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
 if(!token)return null;
 const {data,error}=await supabaseAdmin.auth.getUser(token);
 if(error||data.user?.email?.toLowerCase()!=="hogstud800@gmail.com")return null;
 const role=await supabaseAdmin.from("app_user_roles").select("role").eq("user_id",data.user.id).eq("role","admin").limit(1).maybeSingle();
 return !role.error&&role.data?data.user:null;
}
export async function GET(req:Request){
 const u=await owner(req); if(!u)return NextResponse.json({ok:false,error:"Owner access required"},{status:403,headers});
 const {data,error}=await supabaseAdmin.from("asc_widget_keys").select("expires_at").eq("user_id",u.id).maybeSingle();
 if(error)return NextResponse.json({ok:false,error:"Could not load widget settings"},{status:503,headers});
 return NextResponse.json({ok:true,expires_at:data?.expires_at??null},{headers});
}
export async function POST(req:Request){
 const u=await owner(req); if(!u)return NextResponse.json({ok:false,error:"Owner access required"},{status:403,headers});
 const key="ascw_"+randomBytes(32).toString("hex"); const expires_at=new Date(Date.now()+180*86400000).toISOString();
 const {error}=await supabaseAdmin.from("asc_widget_keys").upsert({user_id:u.id,token_hash:createHash("sha256").update(key).digest("hex"),created_at:new Date().toISOString(),expires_at},{onConflict:"user_id"});
 if(error)return NextResponse.json({ok:false,error:"Could not generate widget key"},{status:503,headers});
 return NextResponse.json({ok:true,key,expires_at},{headers});
}
export async function DELETE(req:Request){
 const u=await owner(req); if(!u)return NextResponse.json({ok:false,error:"Owner access required"},{status:403,headers});
 const {error}=await supabaseAdmin.from("asc_widget_keys").delete().eq("user_id",u.id);
 return NextResponse.json({ok:!error},{status:error?503:200,headers});
}
