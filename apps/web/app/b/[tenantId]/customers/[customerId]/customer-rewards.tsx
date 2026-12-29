import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { formatDate } from "@/lib/time";
import { rewardLabel, type CustomerRewards, type Reward } from "@/lib/types";
import {
  enrollCustomer,
  issueReward,
  unenrollCustomer,
  voidReward,
} from "../../loyalty-actions";

const STATUS: Record<Reward["status"], string> = {
  open: "Open",
  redeemed: "Used",
  void: "Voided",
  expired: "Expired",
};
const SOURCE: Record<Reward["source"], string> = {
  earned: "Earned",
  converted: "From points",
  manual: "Issued by hand",
};

/** A customer's membership in the rewards program, their progress and their rewards. */
export function CustomerRewardsSection({
  tenantId,
  customerId,
  data,
  money,
  timeZone,
  canManage,
}: {
  tenantId: string;
  customerId: string;
  data: CustomerRewards;
  money: (n: number) => string;
  timeZone: string;
  canManage: boolean;
}) {
  const open = data.rewards.filter((r) => r.status === "open");
  return (
    <section className="space-y-2">
      <h2 className="font-medium">Rewards</h2>
      <div className="card space-y-3">
        {data.member ? (
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p>
              <span className="text-2xl font-semibold tabular-nums">
                {open.length}
              </span>{" "}
              open reward{open.length === 1 ? "" : "s"}
              <span className="ml-2 text-sm text-stone-500">
                {money(Math.max(0, data.member.progressMinor))} of{" "}
                {money(data.thresholdMinor)} toward the next · member since{" "}
                {formatDate(data.member.enrolledAt, timeZone)}
              </span>
            </p>
            {canManage && (
              <ActionForm
                action={unenrollCustomer.bind(null, tenantId, customerId)}
              >
                <button className="text-sm text-stone-500 hover:underline">
                  Remove from program
                </button>
              </ActionForm>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-stone-600">
              Not in the rewards program
              {data.programOn ? "" : " (the program is off)"}.
            </p>
            <ActionForm
              action={enrollCustomer.bind(null, tenantId, customerId)}
            >
              <button className="btn-secondary">Join rewards</button>
            </ActionForm>
          </div>
        )}

        {data.rewards.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="pb-1">Reward</th>
                <th className="pb-1">Issued</th>
                <th className="pb-1">Status</th>
                <th className="pb-1" />
              </tr>
            </thead>
            <tbody>
              {data.rewards.map((r) => (
                <tr key={r.id} className="border-t border-stone-100 align-top">
                  <td className="py-1.5">
                    <span className="font-medium">{rewardLabel(r, money)}</span>
                    <span className="block text-xs text-stone-500">
                      {SOURCE[r.source]}
                      {r.note ? `: ${r.note}` : ""}
                    </span>
                  </td>
                  <td className="py-1.5 text-stone-600">
                    {formatDate(r.issuedAt, timeZone)}
                  </td>
                  <td className="py-1.5">
                    {STATUS[r.status]}
                    <span className="block text-xs text-stone-500">
                      {r.status === "redeemed" && r.redeemedSaleId ? (
                        <Link
                          href={`/b/${tenantId}/sales/${r.redeemedSaleId}`}
                          className="hover:underline"
                        >
                          −{money(r.redeemedMinor ?? 0)} on a sale
                        </Link>
                      ) : r.status === "open" && !r.usable ? (
                        `Usable from ${formatDate(r.availableAt, timeZone)}`
                      ) : r.status === "open" && r.expiresAt ? (
                        `Expires ${formatDate(r.expiresAt, timeZone)}`
                      ) : null}
                    </span>
                  </td>
                  <td className="py-1.5 text-right">
                    {canManage && r.status === "open" && (
                      <details className="inline-block text-left">
                        <summary className="cursor-pointer text-stone-500 hover:underline">
                          Void
                        </summary>
                        <ActionForm
                          action={voidReward.bind(
                            null,
                            tenantId,
                            customerId,
                            r.id,
                          )}
                          className="mt-1 flex gap-1"
                        >
                          <input
                            name="note"
                            placeholder="Reason"
                            required
                            className="input w-40"
                          />
                          <button className="btn-secondary">Void</button>
                        </ActionForm>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {canManage && (
          <ActionForm
            action={issueReward.bind(null, tenantId, customerId)}
            className="flex flex-wrap items-start gap-2 border-t border-stone-100 pt-3"
          >
            <input
              name="amount"
              inputMode="decimal"
              placeholder="Amount, e.g. 5.00"
              required
              className="input w-36"
            />
            <input
              name="note"
              placeholder="Reason, e.g. birthday"
              required
              className="input min-w-48 flex-1"
            />
            <button className="btn-secondary">Issue reward</button>
          </ActionForm>
        )}
      </div>
    </section>
  );
}
