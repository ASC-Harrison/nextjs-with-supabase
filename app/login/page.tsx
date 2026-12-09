"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [mode, setMode] = useState<"login" | "request" | "recover">("login");
  const [recoveryUser, setRecoveryUser] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState("");

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        setRecoveryUser(session.user.id);
        setPassword("");
        setConfirmation("");
        setError("");
        setNotice("");
        setMode("recover");
      } else if (event === "SIGNED_OUT") {
        setRecoveryUser(null);
      }
    });
    const hash = new URLSearchParams(window.location.hash.slice(1));
    if (hash.has("error_code")) {
      setError("This reset link is invalid or expired. Please request a new one.");
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => data.subscription.unsubscribe();
  }, []);

  async function submit(e: React.FormEvent) {
    if (mode === "login") return handleLogin(e);
    e.preventDefault();
    setLoading(true);
    setNotice("");
    setError("");
    try {
      if (mode === "request") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
          redirectTo: new URL("/login", window.location.origin).href,
        });
        if (error && error.status !== 404) throw new Error("Could not request a reset right now. Wait a minute and try again.");
        setNotice("If this email is registered, check your inbox and spam folder for a reset link.");
      } else {
        if (password.length < 12 || password !== confirmation) throw new Error("Enter at least 12 characters and make sure both passwords match.");
        const { data } = await supabase.auth.getUser();
        if (!recoveryUser || data.user?.id !== recoveryUser) throw new Error("This reset session is no longer valid. Request a new link.");
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        await supabase.auth.signOut({ scope: "global" });
        for (const key of ["asc_user_email", "asc_session_token", "asc_user_name"]) localStorage.removeItem(key);
        setRecoveryUser(null);
        setPassword("");
        setConfirmation("");
        setMode("login");
        setNotice("Password updated. Sign in with your new password.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setLoading(true);
    setError("");
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) {
        setError(authError.message);
        setLoading(false);
        return;
      }
      if (data.session) {
        try {
          localStorage.setItem("asc_user_email", data.user.email ?? "");
          localStorage.setItem("asc_session_token", data.session.access_token);
          localStorage.setItem("asc_user_name", data.user.user_metadata?.full_name || data.user.email || "");
        } catch {}
        window.location.href = "/";
      }
    } catch (e: any) {
      setError(e?.message ?? "Login failed — check your connection and try again");
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight:"100vh", background:"#0a0f1e", display:"flex", alignItems:"center", justifyContent:"center", padding:16, fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Display','Segoe UI',sans-serif" }}>
      <div style={{ width:"100%", maxWidth:400, background:"#162032", border:"1px solid #1e3a5f", borderRadius:20, padding:32, position:"relative", overflow:"hidden" }}>
        <div style={{ position:"absolute", top:0, left:0, right:0, height:2, background:"linear-gradient(90deg,#3b82f6,#8b5cf6,#10b981)" }} />
        
        <div style={{ width:48, height:48, background:"linear-gradient(135deg,#3b82f6,#1d4ed8)", borderRadius:12, display:"flex", alignItems:"center", justifyContent:"center", fontSize:24, marginBottom:16 }}>⚕️</div>
        <div style={{ fontSize:24, fontWeight:900, color:"#f0f6ff", letterSpacing:-0.5, marginBottom:4 }}>Baxter ASC</div>
        <div style={{ fontSize:13, color:"#64748b", marginBottom:28 }}>{mode === "recover" ? "Choose a new password" : mode === "request" ? "Get a password reset link by email" : "Sign in to access the inventory system"}</div>

        {error && (
          <div style={{ background:"rgba(239,68,68,0.1)", border:"1px solid rgba(239,68,68,0.3)", borderRadius:10, padding:"12px 14px", fontSize:13, color:"#fca5a5", marginBottom:16 }}>
            {error}
          </div>
        )}

        {notice && <p role="status" style={{color:"#a7f3d0"}}>{notice}</p>}
        <form onSubmit={submit}>
          {mode !== "recover" && <>
          <div style={{ fontSize:11, fontWeight:700, color:"#64748b", textTransform:"uppercase", letterSpacing:0.5, marginBottom:6 }}>Email</div>
          <input
            value={email}
            onChange={e => setEmail(e.target.value)}
            type="email"
            placeholder="you@example.com"
            required
            autoComplete="email"
            autoCapitalize="none"
            style={{ width:"100%", borderRadius:10, border:"1px solid #1e3a5f", background:"#111827", color:"#f0f6ff", padding:"13px 14px", fontSize:15, fontFamily:"inherit", outline:"none", marginBottom:14, boxSizing:"border-box" }}
          />
          </>}
          {mode !== "request" && <>
          <div style={{ fontSize:11, fontWeight:700, color:"#64748b", textTransform:"uppercase", letterSpacing:0.5, marginBottom:6 }}>{mode === "recover" ? "New password" : "Password"}</div>
          <input
            value={password}
            onChange={e => setPassword(e.target.value)}
            type="password"
            placeholder="••••••••"
            required
            autoComplete={mode === "recover" ? "new-password" : "current-password"}
            minLength={mode === "recover" ? 12 : undefined}
            style={{ width:"100%", borderRadius:10, border:"1px solid #1e3a5f", background:"#111827", color:"#f0f6ff", padding:"13px 14px", fontSize:15, fontFamily:"inherit", outline:"none", marginBottom:20, boxSizing:"border-box" }}
          />
          {mode === "recover" && <label style={{display:"grid",gap:6,color:"#e2e8f0",marginBottom:16}}>Confirm new password<input type="password" required autoComplete="new-password" minLength={12} value={confirmation} onChange={e => setConfirmation(e.target.value)} style={{borderRadius:10,padding:12}} /></label>}
          </>}
          <button
            type="submit"
            disabled={loading}
            style={{ width:"100%", borderRadius:10, padding:14, fontSize:15, fontWeight:800, cursor:loading?"not-allowed":"pointer", border:"none", background:"linear-gradient(135deg,#3b82f6,#1d4ed8)", color:"#fff", fontFamily:"inherit", opacity:loading?0.6:1 }}
          >
            {loading ? "Please wait…" : mode === "recover" ? "Save new password" : mode === "request" ? "Email reset link" : "Sign In"}
          </button>
        </form>
        {mode !== "recover" && <button type="button" disabled={loading} onClick={() => { setMode(mode === "login" ? "request" : "login"); setError(""); setNotice(""); setPassword(""); }} style={{display:"block",margin:"16px auto 0",background:"transparent",border:0,color:"#93c5fd",cursor:"pointer",textDecoration:"underline"}}>{mode === "login" ? "Forgot password?" : "Back to sign in"}</button>}

        <div style={{ marginTop:20, fontSize:12, color:"#334155", textAlign:"center", lineHeight:1.6 }}>
          Contact your administrator if you need access.<br/>
          Sessions last 8 hours.
        </div>
      </div>
    </div>
  );
}
