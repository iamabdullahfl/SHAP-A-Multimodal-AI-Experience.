"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiRequest } from "@/lib/api";
import { Icon } from "@/components/icon";

export function PasswordConfirmScreen() {
  const params = useSearchParams();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setSuccess("");
    if (!token) { setError("This reset link does not contain a token. Request a new reset link."); return; }
    if (password.length < 10) { setError("Use at least 10 characters for your password."); return; }
    if (password !== confirm) { setError("The passwords do not match."); return; }
    setBusy(true);
    try {
      const result = await apiRequest<{ message?: string }>("/api/v1/auth/password-reset/confirm", { method: "POST", body: JSON.stringify({ token, password }) });
      setSuccess(result.message || "Password updated. You can sign in now.");
      setPassword(""); setConfirm("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The password could not be updated.");
    } finally { setBusy(false); }
  }

  return <main className="auth-shell">
    <div className="auth-decoration" aria-hidden="true"><div className="auth-ring auth-ring-one"/><div className="auth-ring auth-ring-two"/><div className="auth-spark auth-spark-one"/><div className="auth-spark auth-spark-two"/><div className="auth-decoration-note">THINK / MAKE / MOVE</div></div>
    <section className="auth-card">
      <Link className="auth-brand" href="/"><span className="auth-brand-mark"><Icon name="grid" size={27}/></span><span>shap<span>.</span></span></Link>
      <div className="eyebrow signal">ACCOUNT RECOVERY</div>
      <h1>Choose a new password.</h1>
      <p className="auth-description">Create a new password for your SHAP account. This secure link expires after 30 minutes.</p>
      <form className="auth-form" onSubmit={submit}>
        <div className="field-block"><label className="field-label" htmlFor="new-password">New password</label><input id="new-password" className="field-input" autoComplete="new-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={10} required placeholder="At least 10 characters"/></div>
        <div className="field-block"><label className="field-label" htmlFor="confirm-password">Confirm password</label><input id="confirm-password" className="field-input" autoComplete="new-password" type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={10} required placeholder="Enter it again"/></div>
        {error && <div className="auth-alert error" role="alert"><Icon name="info" size={16}/><span>{error}</span></div>}
        {success && <div className="auth-alert success" role="status"><Icon name="check-circle" size={16}/><span>{success}</span></div>}
        <button className="button button-signal auth-submit" type="submit" disabled={busy || !token}>{busy ? <><span className="button-spinner"/> Updating…</> : <>Update password <Icon name="arrow-right" size={16}/></>}</button>
      </form>
      <div className="auth-switch">Back to <Link href="/login">sign in</Link></div>
      <div className="auth-foot"><span><Icon name="lock" size={13}/> Secure workspace access</span><Link href="/">Back to SHAP</Link></div>
    </section>
    <div className="auth-bottom-note">A workspace for intelligent work. <span>SHAP / PRIVATE BY DESIGN</span></div>
  </main>;
}
