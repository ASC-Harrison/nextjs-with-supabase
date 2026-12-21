import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

type Body = {
  storage_area_id: string;
  item_id: string;
  on_hand: number | null;
  par_level: number | null;
  low_level: number | null;
  expected_on_hand?: number | null;
  expected_par_level?: number | null;
};

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE;

  if (!url || !key) {
    throw new Error(
      "Missing env: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
    );
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function cleanNonNegativeInt(val: unknown, field: string) {
  if (val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) {
    throw new Error(`${field} must be a nonnegative whole number`);
  }
  return n;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;

    if (!body?.storage_area_id || !body?.item_id) {
      return NextResponse.json(
        { ok: false, error: "Missing storage_area_id or item_id" },
        { status: 400 }
      );
    }

    const on_hand = cleanNonNegativeInt(body.on_hand, "on_hand");
    const par_level = cleanNonNegativeInt(body.par_level, "par_level");
    const low_level = cleanNonNegativeInt(body.low_level, "low_level");

    const supabase = getServiceClient();

    const payload = {
      storage_area_id: body.storage_area_id,
      item_id: body.item_id,
      on_hand,
      par_level,
      low_level,
      updated_at: new Date().toISOString(),
    };

    // Existing location corrections protect against overwriting a concurrent use,
    // restock or PAR update. Only the selected item and area are modified.
    if ("expected_on_hand" in body && "expected_par_level" in body) {
      if (on_hand === null || par_level === null) {
        return NextResponse.json({ ok: false, error: "On hand and PAR are required." }, { status: 400 });
      }
      const expectedOnHand = cleanNonNegativeInt(body.expected_on_hand, "expected_on_hand");
      const expectedPar = cleanNonNegativeInt(body.expected_par_level, "expected_par_level");
      const changes: { on_hand: number; updated_at: string; par_level?: number } = {
        on_hand, updated_at: payload.updated_at,
      };
      if (par_level !== expectedPar) changes.par_level = par_level;
      let update = supabase.from("storage_inventory").update(changes)
        .eq("item_id", body.item_id).eq("storage_area_id", body.storage_area_id);
      update = expectedOnHand === null ? update.is("on_hand", null) : update.eq("on_hand", expectedOnHand);
      update = expectedPar === null ? update.is("par_level", null) : update.eq("par_level", expectedPar);
      const { data: row, error } = await update.select("on_hand,par_level,low_level").maybeSingle();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      if (!row) return NextResponse.json({ ok: false, error: "This area's counts changed while you were editing. Cancel, refresh the area and reopen the item." }, { status: 409 });
      return NextResponse.json({ ok: true, row });
    }

    const { data: row, error } = await supabase
      .from("storage_inventory")
      .upsert(payload, { onConflict: "item_id,storage_area_id" })
      .select("on_hand,par_level,low_level")
      .single();

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true, row });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message ?? "Unknown error" },
      { status: 500 }
    );
  }
}
