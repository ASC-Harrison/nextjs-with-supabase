"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "BMSdz66vdOV6IRhh5ObmNo8hnU8YlznA3mTxP22SG1JmRrSEhyeurlf5g2qKezphEc76qAjfIkBD9vI2PY9PNJI";

function keyBytes(value: string) {
  const raw = atob((value + "=".repeat((4 - value.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

function supported() {
  return typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;
}

async function registerDevice(db: SupabaseClient, ask: boolean): Promise<string> {
  if (!supported()) throw new Error("On iPhone or iPad, add ASC Inventory to your Home Screen and open it there to enable phone alerts.");
  let permission = Notification.permission;
  if (ask && permission !== "granted") permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Allow notifications in your device settings to receive phone alerts.");
  const { data } = await db.auth.getSession();
  if (!data.session) throw new Error("Please sign in again.");
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) });
  const response = await fetch("/api/push-subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || "Could not enable phone notifications.");
  return subscription.endpoint;
}

// If permissions are already granted, link the device to this signed-in
// account before submitting the request. Never block a supply request on push.
export async function prepareRestockPush(db: SupabaseClient): Promise<string | null> {
  if (!supported() || Notification.permission !== "granted") return null;
  return Promise.race([
    registerDevice(db, false).catch(() => null),
    new Promise<null>(resolve => setTimeout(() => resolve(null), 3000)),
  ]);
}

type Ready = { request_id: string; item_name: string; requested_by: string; created_at: string };

export default function RestockReadyAlerts({ db, area, staffName }: { db: SupabaseClient; area: string; staffName?: string }) {
  const [rows, setRows] = useState<Ready[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      let query = db.from("restock_ready_notifications")
        .select("request_id,item_name,requested_by,created_at")
        .eq("requested_from", area).is("read_at", null)
        .order("created_at", { ascending: false }).limit(20);
      if (staffName?.trim()) query = query.eq("requested_by", staffName.trim());
      const { data, error } = await query;
      if (active && !error) setRows(data ?? []);
    }
    setRows([]);
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20000);
    window.addEventListener("focus", load);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", load); };
  }, [db, area, staffName]);

  useEffect(() => {
    let active = true;
    void prepareRestockPush(db).then(endpoint => { if (active) setEnabled(Boolean(endpoint)); });
    return () => { active = false; };
  }, [db]);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      await registerDevice(db, true);
      setEnabled(true);
      setMessage("Phone alerts enabled for new restock requests from this device.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not enable notifications.");
    } finally { setBusy(false); }
  }

  async function dismiss(id: string) {
    const { error } = await db.from("restock_ready_notifications").update({ read_at: new Date().toISOString() }).eq("request_id", id);
    if (!error) setRows(previous => previous.filter(row => row.request_id !== id));
  }

  return (
    <section style={{ marginBottom: 12, border: "1px solid #28445d", borderRadius: 12, background: "#142237", padding: 12, color: "#e7efff", fontSize: 13 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
        <strong>🔔 Restock alerts</strong>
        {enabled ? <span style={{ color: "#86efac" }}>Phone alerts enabled</span> :
          <button type="button" disabled={busy} onClick={() => void enable()} style={{ padding: "8px 12px", border: "1px solid #42688d", background: "#223c5e", borderRadius: 8, color: "#e7efff", fontWeight: 700 }}>{busy ? "Enabling…" : "Enable phone alerts"}</button>}
      </div>
      {message && <div role="status" style={{ marginTop: 8, color: "#cbd5e1" }}>{message}</div>}
      {rows.map(row => <div key={row.request_id} style={{ marginTop: 8, padding: 10, background: "#153b34", border: "1px solid #2c6656", borderRadius: 8, display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
        <div><strong style={{ color: "#a7f3d0" }}>✅ Supplies Restocked</strong><div>{row.item_name} has been restocked.</div><small style={{ color: "#b5d3cd" }}>{row.requested_by} · {new Date(row.created_at).toLocaleString()}</small></div>
        <button type="button" onClick={() => void dismiss(row.request_id)} style={{ padding: 7, color: "#cee9e0", background: "transparent", border: "1px solid #46786c", borderRadius: 7 }}>Dismiss</button>
      </div>)}
    </section>
  );
}
