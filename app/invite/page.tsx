import type { Metadata } from "next";
import { InviteAccept } from "./invite-accept";
export const metadata: Metadata = { title: "Accept invitation · SHAP", description: "Join a SHAP workspace." };
export default async function InvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <InviteAccept token={token || ""} />;
}
