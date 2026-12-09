import { NextResponse } from "next/server";

function retired() {
  return NextResponse.json({ ok: false, error: "Brooklyn messaging has been retired." }, { status: 410 });
}

export const GET = retired;
export const POST = retired;
export const PATCH = retired;
