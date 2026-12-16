"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

export function InviteAccept({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const valid = useMemo(() => token.length >= 20 && token.length <= 200, [token]);

  async function accept() {
    setBusy(true); setStatus(null);
    try {
      const response = await fetch("/api/v1/workspace/invitations/accept", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin", body: JSON.stringify({ token }), cache: "no-store",
      });
      const body = await response.json().catch(() => ({})) as { message?: string; success?: boolean };
      if (!response.ok) throw new Error(body.message || `Invitation could not be accepted (${response.status}).`);
      setStatus({ type: "success", message: "Invitation accepted. Your workspace access is ready." });
    } catch (error) { setStatus({ type: "error", message: error instanceof Error ? error.message : "Invitation could not be accepted." }); }
    finally { setBusy(false); }
  }

  return <main className="auth-shell"><section className="auth-card"><div className="auth-brand">SHAP</div><div className="eyebrow">WORKSPACE INVITATION</div><h1>Join a workspace.</h1><p>Accept this invitation using the SHAP account associated with the invited email address.</p>
    {!valid && <div className="auth-alert error" role="alert">This invitation link is incomplete or invalid.</div>}
    {status && <div className={`auth-alert ${status.type}`} role="status">{status.message}</div>}
    <button className="primary-button" disabled={!valid || busy || status?.type === "success"} onClick={() => void accept()}>{busy ? "Accepting invitation…" : status?.type === "success" ? "Invitation accepted" : "Accept invitation"}</button>
    <p className="auth-footnote">Not signed in? <Link href={`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`}>Sign in first</Link>, then reopen this invitation.</p>
    {status?.type === "success" && <Link href="/">Open SHAP workspace →</Link>}
  </section></main>;
}
