import { api } from "@/lib/api";
import type { RewardSettings } from "@/lib/types";
import { SettingsForm } from "./settings-form";

export default async function RewardSettingsPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const settings = await api<RewardSettings>("/rewards/settings", { tenantId });
  return <SettingsForm tenantId={tenantId} settings={settings} />;
}
