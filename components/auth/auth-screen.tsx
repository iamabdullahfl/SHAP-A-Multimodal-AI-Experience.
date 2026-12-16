"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { apiRequest } from "@/lib/api";
import { Icon } from "@/components/icon";

type Mode = "login" | "register" | "reset";

function Mark() {
  return <div className="auth-brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M20 3.5c5.6 0 10.2 4.5 10.2 10.1 0 3.2-1.5 5.9-3.8 7.7 2.3 1.8 3.8 4.6 3.8 7.7 0 5.6-4.6 10.1-10.2 10.1S9.8 34.6 9.8 29c0-3.1 1.5-5.9 3.8-7.7-2.3-1.8-3.8-4.5-3.8-7.7C9.8 8 14.4 3.5 20 3.5Z" fill="currentColor" opacity=".16"/><path d="M20 5v30M5 20h30M9.4 9.4l21.2 21.2M30.6 9.4 9.4 30.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"/><circle cx="20" cy="20" r="4.4" fill="#fff" stroke="currentColor" strokeWidth="2"/></svg></div>;
}

export function AuthScreen({ mode, redirectTo }: { mode: Mode; redirectTo?: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const copy = mode === "login"
    ? { eyebrow: "WELCOME BACK", title: "Good to have you here.", description: "Sign in to return to your conversations, creative work, and agents.", action: "Sign in" }
    : mode === "register"
      ? { eyebrow: "START WITH SHAP", title: "Make room for what's next.", description: "Create your workspace and bring your thinking, tools, and ideas together.", action: "Create account" }
      : { eyebrow: "ACCOUNT RECOVERY", title: "Let's get you back in.", description: "Enter your account email and we'll send a secure reset link if an account exists.", action: "Send reset link" };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setSuccess("");
    if (mode !== "reset" && password.length < (mode === "register" ? 10 : 1)) {
      setError(mode === "register" ? "Use at least 10 characters for your password." : "Enter your password."); return;
    }
    if (mode === "register" && !name.trim()) { setError("Enter your name to create an account."); return; }
    setBusy(true);
    try {
      if (mode === "login") {
        await apiRequest("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
        window.location.assign(redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/");
      } else if (mode === "register") {
        const result = await apiRequest<{ email_verification_required?: boolean; message?: string }>("/api/v1/auth/register", { method: "POST", body: JSON.stringify({ full_name: name.trim(), email: email.trim(), password }) });
        if (result.email_verification_required) setSuccess(result.message || "Check your email to verify your account, then sign in.");
        else window.location.assign(redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//") ? redirectTo : "/");
      } else {
        const result = await apiRequest<{ message?: string }>("/api/v1/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email: email.trim() }) });
        setSuccess(result.message || "If an account exists for this email, a password reset link has been sent.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request couldn't be completed. Please try again.");
    } finally { setBusy(false); }
  }

  return <main className="auth-shell">
    <div className="auth-decoration" aria-hidden="true"><div className="auth-ring auth-ring-one"/><div className="auth-ring auth-ring-two"/><div className="auth-spark auth-spark-one"/><div className="auth-spark auth-spark-two"/><div className="auth-decoration-note">THINK / MAKE / MOVE</div></div>
    <section className="auth-card">
      <Link className="auth-brand" href="/"><Mark/><span>shap<span>.</span></span></Link>
      <div className="eyebrow">{copy.eyebrow}</div>
      <h1>{copy.title}</h1>
      <p className="auth-description">{copy.description}</p>
      <form className="auth-form" onSubmit={submit}>
        {mode === "register" && <div className="field-block"><label className="field-label" htmlFor="auth-name">Full name</label><input id="auth-name" className="field-input" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" required/></div>}
        <div className="field-block"><label className="field-label" htmlFor="auth-email">Email address</label><input id="auth-email" className="field-input" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required/></div>
        {mode !== "reset" && <div className="field-block"><div className="auth-password-label"><label className="field-label" htmlFor="auth-password">Password</label>{mode === "login" && <Link href="/reset-password">Forgot password?</Link>}</div><div className="auth-password-wrap"><input id="auth-password" className="field-input" type={showPassword ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "register" ? "At least 10 characters" : "Your password"} required minLength={mode === "register" ? 10 : 1}/><button type="button" className="auth-show-password" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}><Icon name={showPassword ? "eye-off" : "eye"} size={16}/></button></div></div>}
        {error && <div className="auth-alert error" role="alert"><Icon name="info" size={16}/><span>{error}</span></div>}
        {success && <div className="auth-alert success" role="status"><Icon name="check-circle" size={16}/><span>{success}</span></div>}
        <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? <><span className="button-spinner"/> Please wait…</> : <>{copy.action}<Icon name="arrow-right" size={16}/></>}</button>
      </form>
      <div className="auth-switch">{mode === "login" ? <>New to SHAP? <Link href="/register">Create an account</Link></> : mode === "register" ? <>Already have an account? <Link href="/login">Sign in</Link></> : <>Remembered your password? <Link href="/login">Return to sign in</Link></>}</div>
      <div className="auth-foot"><span><Icon name="lock" size={13}/> Secure workspace access</span><Link href="/">Back to SHAP</Link></div>
    </section>
    <div className="auth-bottom-note">A workspace for intelligent work. <span>SHAP / PRIVATE BY DESIGN</span></div>
  </main>;
}
