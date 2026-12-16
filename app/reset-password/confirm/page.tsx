import type { Metadata } from "next";
import { Suspense } from "react";
import { PasswordConfirmScreen } from "@/components/auth/password-confirm-screen";

export const metadata: Metadata = { title: "Choose a new password · SHAP", description: "Set a new password for your SHAP account." };

export default function ConfirmPasswordPage() {
  return <Suspense fallback={<main className="auth-shell"><section className="auth-card"><p>Loading secure password reset…</p></section></main>}><PasswordConfirmScreen /></Suspense>;
}
