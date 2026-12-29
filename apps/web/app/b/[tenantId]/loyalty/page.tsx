import { redirect } from 'next/navigation';

/** The old Loyalty page: rewards have their own menu now. */
export default async function LoyaltyPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  redirect(`/b/${tenantId}/rewards`);
}
