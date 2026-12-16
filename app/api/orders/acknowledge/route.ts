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

    const clearDuplicate = body?.clear_duplicate === true;
    if (clearDuplicate && kind !== "FOLLOW_UP") {
      return NextResponse.json({ ok:false, error:"Only a follow-up can be cleared as a duplicate." }, { status:400 });
    }
    const note = clearDuplicate
      ? "Duplicate follow-up cleared. See Kaya’s earlier update for this order."
      : typeof body?.note === "string" ? body.note.trim() : "";
    const requestedAt=typeof body?.request_at==="string"?body.request_at:"";
    if (!note || note.length>1500 || !Number.isFinite(Date.parse(requestedAt))) {
      return NextResponse.json({ok:false,error:"Enter a response note (up to 1,500 characters) and refresh if needed."},{status:400});
    }
    if (clearDuplicate) {
      const prior = await supabaseAdmin.from("order_acknowledgment_notes").select("id")
        .eq("order_id", orderId).eq("kind", "FOLLOW_UP").eq("acknowledged_by", "Kaya")
        .lt("request_at", requestedAt).limit(1).maybeSingle();
      if (prior.error) throw prior.error;
      if (!prior.data) {
        return NextResponse.json({ ok:false, error:"No earlier update is saved for this order. Use Acknowledge & Add Note instead." }, { status:409 });
      }
    }
    const {data:order,error}=await supabaseAdmin.rpc("save_order_acknowledgment_note",{
      p_order:orderId,p_kind:kind,p_request_at:requestedAt,p_by:clearDuplicate ? "Kaya (duplicate cleared)" : "Kaya",p_note:note,
    });
    if(error)throw error;
    if(!order)return NextResponse.json({ok:false,error:"This issue or follow-up changed or was already acknowledged. Refresh and try again."},{status:409});
    return NextResponse.json({ ok:true, order });
  } catch (error) {
    return NextResponse.json({ ok:false, error:error instanceof Error ? error.message : "Could not save acknowledgment" }, { status:500 });
  }
}
