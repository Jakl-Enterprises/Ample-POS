import Link from "next/link";

/** "Program is ON/OFF", linking to Program Settings. */
export function ProgramStatus({
  tenantId,
  enabled,
}: {
  tenantId: string;
  enabled: boolean;
}) {
  return (
    <Link
      href={`/b/${tenantId}/rewards/settings`}
      className={`rounded-full px-3 py-1 text-sm font-medium ${enabled ? "bg-teal-50 text-teal-800" : "bg-stone-100 text-stone-600"}`}
    >
      Program is {enabled ? "ON" : "OFF"}
    </Link>
  );
}
