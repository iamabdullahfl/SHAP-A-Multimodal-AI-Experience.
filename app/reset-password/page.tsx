import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/auth-screen";
export const metadata: Metadata = { title: "Reset password · SHAP", description: "Recover access to your SHAP workspace." };
export default function ResetPasswordPage() { return <AuthScreen mode="reset" />; }
