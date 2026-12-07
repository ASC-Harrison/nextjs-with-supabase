import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const ALLOWED_ROLES = ["admin", "staff", "preop"];

function bearerToken(req: Request) {
  const header = req.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

function cleanNumber(value: unknown) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim();
  return cleaned ? cleaned.slice(0, 120) : null;
}

export async function POST(req: Request) {
  try {
    const token = bearerToken(req);
    if (!token) return NextResponse.json({ ok:false, error:"Sign in required" }, { status:401 });
    const { data:authData, error:authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !authData.user) return NextResponse.json({ ok:false, error:"Invalid session" }, { status:401 });

    const { data:roleRow, error:roleError } = await supabaseAdmin
      .from("app_user_roles").select("role").eq("user_id", authData.user.id)
      .in("role", ALLOWED_ROLES).limit(1).maybeSingle();
    if (roleError) throw roleError;
    if (!roleRow) return NextResponse.json({ ok:false, error:"Staff access required" }, { status:403 });

    const body = await req.json().catch(() => null);
    const orderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";
    if (!orderId) return NextResponse.json({ ok:false, error:"Order is required" }, { status:400 });

    const updatedAt = new Date().toISOString();
    const updatedBy =
      (typeof authData.user.user_metadata?.full_name === "string" && authData.user.user_metadata.full_name.trim()) ||
      authData.user.email || "ASC Staff";

    const { data:order, error } = await supabaseAdmin.from("order_requests").update({
      po_number:cleanNumber(body?.po_number),
      shipping_tracking_number:cleanNumber(body?.shipping_tracking_number),
      order_details_updated_at:updatedAt,
      order_details_updated_by:updatedBy,
    }).eq("id", orderId)
      .select("id,po_number,shipping_tracking_number,order_details_updated_at,order_details_updated_by")
      .maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({ ok:false, error:"Order not found" }, { status:404 });
    return NextResponse.json({ ok:true, order });
  } catch (error) {
    return NextResponse.json({ ok:false, error:error instanceof Error ? error.message : "Could not save order numbers" }, { status:500 });
  }
}
