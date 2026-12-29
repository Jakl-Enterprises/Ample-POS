"use client";

import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import type { RewardSettings } from "@/lib/types";
import { saveRewardSettings } from "../../loyalty-actions";

const PRESETS = [15, 30, 60, 90];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card space-y-4">
      <h2 className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

/** A switch that posts "on" like a checkbox. */
function Toggle({
  name,
  label,
  help,
  checked,
  onChange,
}: {
  name: string;
  label: string;
  help: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-sm text-stone-500">{help}</span>
      </span>
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-teal-600 ${checked ? "bg-teal-600" : "bg-stone-300"}`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`}
        />
      </span>
    </label>
  );
}

export function SettingsForm({
  tenantId,
  settings,
}: {
  tenantId: string;
  settings: RewardSettings;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [kind, setKind] = useState(settings.rewardKind);
  const startExpiry =
    settings.expiryDays === null
      ? "none"
      : PRESETS.includes(settings.expiryDays)
        ? String(settings.expiryDays)
        : "custom";
  const [expiry, setExpiry] = useState(startExpiry);
  const [noEnd, setNoEnd] = useState(settings.trackingEndsOn === null);
  const [autoEnroll, setAutoEnroll] = useState(settings.autoEnroll);
  const [promptEnroll, setPromptEnroll] = useState(settings.promptEnroll);
  const [notifyEarned, setNotifyEarned] = useState(settings.notifyEarned);
  const pill = (active: boolean) =>
    `rounded-md border px-3 py-1.5 text-sm ${active ? "border-teal-600 bg-teal-50 font-medium text-teal-800" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"}`;

  return (
    <ActionForm
      action={saveRewardSettings.bind(null, tenantId)}
      className="max-w-3xl"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Program Settings</h1>
            <p className="mt-1 text-stone-600">
              Program is <strong>{enabled ? "ON" : "OFF"}</strong>
            </p>
          </div>
          <button className="btn">Save settings</button>
        </div>

        <Section title="Rewards program">
          <Toggle
            name="enabled"
            label={enabled ? "On" : "Off"}
            help="When off, no purchase earns a reward, no prompt appears and no reward can be applied anywhere. Rewards already issued and these settings are kept."
            checked={enabled}
            onChange={setEnabled}
          />
        </Section>

        <Section title="Earning">
          <label className="block text-sm">
            <span className="font-medium">Purchase threshold ($)</span>
            <input
              name="threshold"
              inputMode="decimal"
              defaultValue={(settings.thresholdMinor / 100).toFixed(2)}
              required
              className="input mt-1 block max-w-40"
            />
            <span className="mt-1 block text-stone-500">
              Cumulative purchases required to earn one reward, after discounts
              and before tax
            </span>
          </label>

          <div className="text-sm">
            <span className="font-medium">Reward amount</span>
            <div className="mt-1 flex items-center gap-2">
              <div
                className="inline-flex overflow-hidden rounded-md border border-stone-300"
                role="radiogroup"
                aria-label="Reward type"
              >
                {(["amount", "percent"] as const).map((k) => (
                  <label
                    key={k}
                    className={`cursor-pointer px-3 py-1.5 ${kind === k ? "bg-teal-600 text-white" : "bg-white text-stone-700"}`}
                  >
                    <input
                      type="radio"
                      name="rewardKind"
                      value={k}
                      checked={kind === k}
                      onChange={() => setKind(k)}
                      className="sr-only"
                    />
                    {k === "amount" ? "$" : "%"}
                  </label>
                ))}
              </div>
              <input
                key={kind}
                name="rewardValue"
                inputMode="decimal"
                defaultValue={
                  kind === "amount"
                    ? (settings.rewardAmountMinor / 100).toFixed(2)
                    : String(settings.rewardPercentBps / 100)
                }
                required
                className="input max-w-32"
                aria-label={kind === "amount" ? "Dollars off" : "Percent off"}
              />
            </div>
            <span className="mt-1 block text-stone-500">
              {kind === "amount"
                ? "Dollars off, once the threshold is met"
                : "Percent off the sale the reward is used on, once the threshold is met"}
            </span>
          </div>

          <div className="text-sm">
            <span className="font-medium">Reward expiration</span>
            <div
              className="mt-1 flex flex-wrap items-center gap-2"
              role="radiogroup"
              aria-label="Reward expiration"
            >
              {[
                ["none", "None"],
                ...PRESETS.map((d) => [String(d), `${d} days`]),
                ["custom", "Custom"],
              ].map(([value, label]) => (
                <label
                  key={value}
                  className={`cursor-pointer ${pill(expiry === value)}`}
                >
                  <input
                    type="radio"
                    name="expiry"
                    value={value}
                    checked={expiry === value}
                    onChange={() => setExpiry(value)}
                    className="sr-only"
                  />
                  {label}
                </label>
              ))}
              {expiry === "custom" && (
                <span className="flex items-center gap-1">
                  <input
                    name="expiryCustom"
                    inputMode="numeric"
                    defaultValue={
                      startExpiry === "custom"
                        ? String(settings.expiryDays)
                        : ""
                    }
                    placeholder="0"
                    className="input w-20"
                    aria-label="Custom days"
                  />
                  days
                </span>
              )}
            </div>
            <span className="mt-1 block text-stone-500">
              {expiry === "custom" ? "0 is no expiration. " : ""}Counted from
              the day the reward is earned
            </span>
          </div>

          <fieldset className="text-sm">
            <legend className="font-medium">Spending past the threshold</legend>
            <div className="mt-1 space-y-2">
              {(
                [
                  [
                    "carry",
                    "Earn every reward reached, carry the rest",
                    "$250 on a $100 threshold earns 2 rewards and carries $50 to the next one",
                  ],
                  [
                    "one_carry",
                    "Earn one reward per sale, carry the rest",
                    "$250 on a $100 threshold earns 1 reward and carries $150",
                  ],
                  [
                    "reset",
                    "Earn one reward and start again from $0",
                    "$250 on a $100 threshold earns 1 reward; the rest doesn’t count",
                  ],
                ] as const
              ).map(([value, label, help]) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-2"
                >
                  <input
                    type="radio"
                    name="overflow"
                    value={value}
                    defaultChecked={settings.overflow === value}
                    className="mt-1"
                  />
                  <span>
                    <span className="block">{label}</span>
                    <span className="block text-stone-500">{help}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </Section>

        <Section title="Purchase tracking period">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="font-medium">Start date</span>
              <input
                name="trackingStartsOn"
                type="date"
                defaultValue={settings.trackingStartsOn}
                required
                className="input mt-1"
              />
              <span className="mt-1 block text-stone-500">
                Earning begins on this day. Purchases before it credit nothing.
              </span>
            </label>
            <label className="block text-sm">
              <span className="font-medium">End date</span>
              <input
                name="trackingEndsOn"
                type="date"
                defaultValue={settings.trackingEndsOn ?? ""}
                disabled={noEnd}
                className="input mt-1 disabled:opacity-50"
              />
              <span className="mt-1 block text-stone-500">
                Not used while “No end date” is checked
              </span>
            </label>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="noEndDate"
              checked={noEnd}
              onChange={(e) => setNoEnd(e.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="block font-medium">No end date</span>
              <span className="block text-stone-500">
                Earning continues indefinitely
              </span>
            </span>
          </label>
        </Section>

        <Section title="Program options">
          <Toggle
            name="autoEnroll"
            label="Automatically enroll customers"
            help="Every customer becomes a member, with no prompt at all"
            checked={autoEnroll}
            onChange={setAutoEnroll}
          />
          <Toggle
            name="promptEnroll"
            label="Prompt to enroll at the register"
            help="Ask the cashier when ringing a sale for a customer who is not a member"
            checked={promptEnroll}
            onChange={setPromptEnroll}
          />
          <Toggle
            name="notifyEarned"
            label="Tell the cashier when a reward is earned"
            help="A notice at the register whenever a sale issues a reward"
            checked={notifyEarned}
            onChange={setNotifyEarned}
          />
          <label className="flex items-start justify-between gap-4 text-sm">
            <span>
              <span className="block font-medium">
                Block redemption after earning
              </span>
              <span className="block text-stone-500">
                Days a reward is held before it can be applied. 0 = redeemable
                immediately
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <input
                name="holdDays"
                inputMode="numeric"
                defaultValue={settings.holdDays}
                required
                className="input w-20"
                aria-label="Days held"
              />
              days
            </span>
          </label>
        </Section>

        <div>
          <button className="btn">Save settings</button>
        </div>
      </div>
    </ActionForm>
  );
}
