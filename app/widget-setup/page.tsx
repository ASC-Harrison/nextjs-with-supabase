"use client";
import {useEffect,useState} from "react";
import {createClient} from "@supabase/supabase-js";
import {WIDGET_SCRIPT} from "@/lib/asc-widget-script";
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
const button={background:"#23446a",border:"1px solid #527ca9",padding:"12px 16px",borderRadius:10,color:"#f1f5f9",fontWeight:700,cursor:"pointer"};
export default function WidgetSetup(){
 const [allowed,setAllowed]=useState<boolean|null>(null);
 const [key,setKey]=useState("");
 const [expires,setExpires]=useState<string|null>(null);
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 async function request(method:string){
  const {data}=await db.auth.getSession(); if(!data.session)throw new Error("Sign in as the inventory owner.");
  const res=await fetch("/api/widget/setup",{method,headers:{Authorization:"Bearer "+data.session.access_token},cache:"no-store"});
  const json=await res.json();if(!res.ok||!json.ok)throw new Error(json.error||"Could not change widget settings.");return json;
 }
 useEffect(()=>{void request("GET").then(v=>{setAllowed(true);setExpires(v.expires_at);}).catch(()=>setAllowed(false));},[]);
 async function copy(value:string,what:string){
  try{await navigator.clipboard.writeText(value);setMessage(what+" copied.");}catch{setMessage("Copy the text manually from the field below.");}
 }
 async function generate(){
  if(expires&&!window.confirm("Create a new key? This disconnects the previously paired widget."))return;
  setBusy(true);try{const r=await request("POST");setKey(r.key);setExpires(r.expires_at);setMessage("New key created. Copy it to Scriptable.");}catch(e){setMessage(e instanceof Error?e.message:"Could not generate key.");}finally{setBusy(false);}
 }
 async function revoke(){
  if(!window.confirm("Disconnect the iPad widget?"))return;
  setBusy(true);try{await request("DELETE");setKey("");setExpires(null);setMessage("Widget disconnected.");}catch(e){setMessage(e instanceof Error?e.message:"Could not disconnect.");}finally{setBusy(false);}
 }
 return <main style={{maxWidth:650,margin:"0 auto",padding:"24px 16px 100px",color:"#e2e8f0",fontFamily:"system-ui"}}>
 <a href="/" style={{color:"#93c5fd"}}>← Home</a><h1>iPad Home Screen Widget</h1>
 {allowed===null?<p>Checking access…</p>:!allowed?<><p>Sign in as the inventory owner to connect the widget.</p><a href="/login" style={{color:"#93c5fd"}}>Sign in</a></>:<>
 <section style={{background:"#142237",border:"1px solid #34506c",borderRadius:18,padding:16,marginBottom:18}}>
 <strong>ASC INVENTORY</strong><div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:12}}>
 {["Low items","On order","Follow-ups","Restocks"].map((label,i)=><div key={label} style={{background:"#20334b",borderRadius:10,padding:12}}><div style={{fontSize:25,fontWeight:800,color:["#fda4af","#93c5fd","#fde68a","#6ee7b7"][i]}}>—</div><div style={{fontSize:13,color:"#cbd5e1"}}>{label}</div></div>)}</div><p style={{fontSize:12,marginBottom:0,color:"#94a3b8"}}>Widget preview · live totals after pairing</p>
 </section>
 <h2>1. Install Scriptable</h2><p>Install the free app from the App Store.</p><a style={{...button,display:"inline-block",textDecoration:"none"}} href="https://apps.apple.com/us/app/scriptable/id1405459188?platform=ipad">Get Scriptable</a>
 <h2>2. Add the widget script</h2><p>Copy the script, open Scriptable, tap +, paste it into the editor and name it ASC Inventory.</p><button style={button} onClick={()=>void copy(WIDGET_SCRIPT,"Widget script")}>Copy widget script</button>
 <details style={{marginTop:8}}><summary>Show script for manual copy</summary><textarea readOnly value={WIDGET_SCRIPT} rows={8} style={{width:"100%",marginTop:8,background:"#101c2e",color:"#cbd5e1"}}/></details>
 <h2>3. Connect securely</h2><p>Create a private read-only key, then copy it. Run the script in Scriptable and paste the key when prompted.</p>
 <div style={{display:"flex",flexWrap:"wrap",gap:10}}><button style={button} disabled={busy} onClick={()=>void generate()}>{expires?"Replace widget key":"Create widget key"}</button>{expires&&<button style={button} disabled={busy} onClick={()=>void revoke()}>Disconnect widget</button>}</div>
 {expires&&<p style={{fontSize:13}}>Key expires {new Date(expires).toLocaleDateString()}.</p>}
 {key&&<div style={{marginTop:12}}><input readOnly value={key} type="password" aria-label="Private widget key" style={{width:"100%",padding:10,background:"#101c2e",color:"#e2e8f0",border:"1px solid #45617e",borderRadius:8}}/><button style={{...button,marginTop:8}} onClick={()=>void copy(key,"Private key")}>Copy private key</button><p style={{fontSize:12,color:"#94a3b8"}}>Keep this key private. It is shown only when created.</p></div>}
 {message&&<p role="status" style={{color:"#a7f3d0"}}>{message}</p>}
 <h2>4. Add to the Home Screen</h2><p>Hold an empty area of your iPad Home Screen, tap Edit → Add Widget, choose Scriptable and add the medium widget. Hold the widget, tap Edit Widget, and select ASC Inventory.</p>
 <p style={{color:"#94a3b8",fontSize:13}}>The widget requests refreshes every 15 minutes, but iPadOS controls the actual timing. Tap it to open the inventory app. Counts only; no inventory changes or purchasing access.</p>
 </>}
 </main>;
}
