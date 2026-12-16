import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth/auth-screen";
export const metadata: Metadata = { title: "Sign in · SHAP", description: "Sign in to your SHAP workspace." };
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const redirectTo = next && next.startsWith("/") && !next.startsWith("//") ? next : undefined;
  return <AuthScreen mode="login" redirectTo={redirectTo} />;
}
