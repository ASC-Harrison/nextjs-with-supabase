import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const MAX_BYTES = 3_500_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const FILE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$/;
const WRITERS = ["admin", "staff", "preop"];
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers });

async function handle(req: Request) {
  try {
    // Authorization headers are populated by this project's authenticated middleware.
    const role = req.headers.get("x-asc-role") ?? "";
    const userId = req.headers.get("x-asc-user-id");
    const writing = req.method === "POST";
    if (!userId || (!WRITERS.includes(role) && (writing || role !== "kaya"))) {
      return json({ error: "Order access required." }, 403);
    }
    const params = new URL(req.url).searchParams;
    const orderId = params.get("order_id") ?? "";
    const name = params.get("photo");
    if (!UUID.test(orderId) || (name !== null && !FILE.test(name))) return json({ error: "Invalid order or photo." }, 400);

    const order = await supabaseAdmin.from("order_requests").select("id,status,issue_reported_at").eq("id", orderId).maybeSingle();
    if (order.error) throw order.error;
    if (!order.data) return json({ error: "Order not found." }, 404);
    const bucket = supabaseAdmin.storage.from("order-issue-shipping-photos");

    if (writing) {
      if (order.data.status !== "ISSUE" || params.get("issue_at") !== order.data.issue_reported_at) {
        return json({ error: "This issue changed. Refresh the order before attaching a photo." }, 409);
      }
      if (req.headers.get("content-type") !== "image/jpeg") return json({ error: "Choose a supported photo." }, 415);
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (bytes.length > MAX_BYTES) return json({ error: "Photo is too large. Try a smaller photo." }, 413);
      if (bytes.length < 5 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
          bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) {
        return json({ error: "The image could not be read as a JPEG photo." }, 415);
      }
      const file = crypto.randomUUID() + ".jpg";
      const uploaded = await bucket.upload(orderId + "/" + file, bytes, { contentType: "image/jpeg", upsert: false, cacheControl: "0" });
      if (uploaded.error) throw uploaded.error;
      return json({ ok: true, photo: { name: file, created_at: new Date().toISOString() } }, 201);
    }

    if (name) {
      const downloaded = await bucket.download(orderId + "/" + name);
      if (downloaded.error || !downloaded.data) return json({ error: "Photo unavailable." }, 404);
      return new Response(downloaded.data, { headers: { ...headers, "Content-Type": "image/jpeg" } });
    }
    const files = await bucket.list(orderId, { limit: 100, sortBy: { column: "created_at", order: "desc" } });
    if (files.error) throw files.error;
    return json({ photos: files.data.filter(file => FILE.test(file.name)).map(({ name, created_at }) => ({ name, created_at })) });
  } catch {
    return json({ error: "Shipping photos are unavailable right now. Try again." }, 503);
  }
}
export const GET = handle;
export const POST = handle;
