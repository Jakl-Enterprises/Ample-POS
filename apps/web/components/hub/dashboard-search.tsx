"use client";

import { GlobalSearch } from "./global-search";
import { useActive } from "./active";

/** The global search bar, shown on the dashboard only; other pages have their own search where they need one. */
export function DashboardSearch({
  tenantId,
  base,
}: {
  tenantId: string;
  base: string;
}) {
  const { onDashboard } = useActive(base, []);
  if (!onDashboard) return null;
  return (
    <div className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50 px-4 py-3 sm:px-6">
      <GlobalSearch tenantId={tenantId} />
    </div>
  );
}
