import {NextResponse} from "next/server";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
export const dynamic="force-dynamic";
async function handle(req:Request){
 const owner=req.headers.get("x-asc-user-id");
 if(!owner||req.headers.get("x-asc-role")!=="admin"||req.headers.get("x-asc-user-email")?.trim().toLowerCase()!=="hogstud800@gmail.com")return NextResponse.json({ok:false,error:"Inventory owner required."},{status:403});
 let enabled:boolean|null=null;
 if(req.method==="POST"){const body=await req.json().catch(()=>null);if(typeof body?.enabled!=="boolean")return NextResponse.json({ok:false,error:"Select On or Off."},{status:400});enabled=body.enabled;}
 const {data,error}=await supabaseAdmin.rpc("asc_auto_submit_settings",{p_owner:owner,p_enabled:enabled});
 if(error)return NextResponse.json({ok:false,error:"Automatic ordering settings are unavailable."},{status:503});
 return NextResponse.json({ok:true,settings:data},{headers:{"Cache-Control":"private, no-store"}});
}
export const GET=handle;
export const POST=handle;
