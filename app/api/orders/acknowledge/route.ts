import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ORDERING_EMAIL } from "@/lib/ordering-contact";

function bearerToken(req: Request) {
  const header = req.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

export async function POST(req: Request) {
  try {
    const token = bearerToken(req);
    if (!token) return NextResponse.json({ ok:false, error:"Sign in required" }, { status:401 });
    const { data:authData, error:authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !authData.user) return NextResponse.json({ ok:false, error:"Invalid session" }, { status:401 });
    if ((authData.user.email || "").trim().toLowerCase() !== ORDERING_EMAIL) {
      return NextResponse.json({ ok:false, error:"Only Kaya can acknowledge this" }, { status:403 });
    }

    const body = await req.json().catch(() => null);
    const orderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";
    const kind = body?.kind === "ISSUE" ? "ISSUE" : body?.kind === "FOLLOW_UP" ? "FOLLOW_UP" : "";
    if (!orderId || !kind) return NextResponse.json({ ok:false, error:"Order and acknowledgment type are required" }, { status:400 });

    const { data:current, error:readError } = await supabaseAdmin.from("order_requests")
      .select("id,status,last_follow_up_at,issue_reported_at").eq("id", orderId).maybeSingle();
    if (readError) throw readError;
    if (!current) return NextResponse.json({ ok:false, error:"Order not found" }, { status:404 });
    if (kind === "FOLLOW_UP" && !current.last_follow_up_at) {
      return NextResponse.json({ ok:false, error:"There is no follow-up to acknowledge" }, { status:409 });
    }
    if (kind === "ISSUE" && (current.status !== "ISSUE" || !current.issue_reported_at)) {
      return NextResponse.json({ ok:false, error:"This issue is no longer open" }, { status:409 });
    }

    const acknowledgedAt = new Date().toISOString();
    const acknowledgedBy =
      (typeof authData.user.user_metadata?.full_name === "string" && authData.user.user_metadata.full_name.trim()) ||
      authData.user.email || "Kaya";
    const update = kind === "FOLLOW_UP"
      ? { follow_up_acknowledged_at:acknowledgedAt, follow_up_acknowledged_by:acknowledgedBy }
      : { issue_acknowledged_at:acknowledgedAt, issue_acknowledged_by:acknowledgedBy };

    let query = supabaseAdmin.from("order_requests").update(update).eq("id", orderId);
    query = kind === "FOLLOW_UP"
      ? query.eq("last_follow_up_at", current.last_follow_up_at)
      : query.eq("status", "ISSUE").eq("issue_reported_at", current.issue_reported_at);
    const { data:order, error } = await query
      .select("id,follow_up_acknowledged_at,follow_up_acknowledged_by,issue_acknowledged_at,issue_acknowledged_by")
      .maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({ ok:false, error:"This order changed. Refresh and try again." }, { status:409 });
    return NextResponse.json({ ok:true, order });
  } catch (error) {
    return NextResponse.json({ ok:false, error:error instanceof Error ? error.message : "Could not save acknowledgment" }, { status:500 });
  }
}
