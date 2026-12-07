import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const ALLOWED_ROLES=["admin","staff","preop","kaya"];

export async function POST(request:Request){
  try{
    const token=(request.headers.get("authorization")||"").replace(/^Bearer /,"");
    if(!token)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});
    const {data:auth,error:authError}=await supabaseAdmin.auth.getUser(token);
    if(authError||!auth.user)return NextResponse.json({ok:false,error:"Sign in required"},{status:401});

    const {data:role,error:roleError}=await supabaseAdmin.from("app_user_roles")
      .select("role").eq("user_id",auth.user.id).in("role",ALLOWED_ROLES).limit(1).maybeSingle();
    if(roleError)throw roleError;
    if(!role)return NextResponse.json({ok:false,error:"Ordering access required"},{status:403});

    const body=await request.json().catch(()=>null);
    const orderId=typeof body?.order_id==="string"?body.order_id.trim():"";
    const price=Number(body?.price);
    if(!/^[0-9a-f-]{36}$/i.test(orderId))return NextResponse.json({ok:false,error:"Choose a Pending order"},{status:400});
    if(!Number.isFinite(price)||price<=0||price>10000000)return NextResponse.json({ok:false,error:"Enter a positive price per order count unit"},{status:400});

    const {data,error}=await supabaseAdmin.rpc("save_pending_order_working_price",{p_order_id:orderId,p_price:price});
    if(error)throw error;
    const order=Array.isArray(data)?data[0]:data;
    if(!order)return NextResponse.json({ok:false,error:"The price was not saved"},{status:409});
    return NextResponse.json({ok:true,order});
  }catch(error){
    return NextResponse.json({ok:false,error:error instanceof Error?error.message:"Could not save the item price"},{status:500});
  }
}
