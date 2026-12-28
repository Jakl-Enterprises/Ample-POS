import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import {
  PanelMissing,
  panelHref,
  SidePanel,
  WithPanel,
} from "@/components/panel/side-panel";
import { api, authConfig } from "@/lib/api";
import { can, type CurrentTenant, type Member, type Role } from "@/lib/types";
import { inviteMember, memberResetLink, updateMember } from "../actions";
import {
  addMemberWithPin,
  createPinLink,
  removePinLink,
  resetMemberPin,
} from "../team-actions";

interface PinLink {
  locationId: string;
  name: string;
  linkCreatedAt: string | null;
}

export default async function TeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ tab?: string; open?: string }>;
}) {
  const { tenantId } = await params;
  const sp = await searchParams;
  const tab = sp.tab === "add" ? "add" : "invite";
  const [current, members, roles, config, me] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<Member[]>("/members", { tenantId }),
    api<Role[]>("/roles", { tenantId }),
    authConfig(),
    api<{ user: { id: string } }>("/me"),
  ]);
  const canManage = can(current.membership.permissions, "members.manage");
  const links =
    canManage && tab === "add"
      ? await api<PinLink[]>("/pin-links", { tenantId })
      : [];
  const grantable = roles.filter((r) => r.key !== "owner");
  const defaultRole = roles.find((r) => r.key === "staff")?.id;
  const hrefFor = (id: string | null) =>
    panelHref(`/b/${tenantId}/team`, { tab: sp.tab }, id);
  const openMember = sp.open
    ? members.find((m) => m.id === sp.open)
    : undefined;
  const panel = sp.open ? (
    openMember ? (
      <MemberPanel
        tenantId={tenantId}
        member={openMember}
        closeHref={hrefFor(null)}
        roles={roles}
        canManage={canManage}
        canResetPassword={
          !openMember.signsInWithPin &&
          config.mode === "password" &&
          openMember.user.id !== me.user.id
        }
      />
    ) : (
      <SidePanel title="Team member" closeHref={hrefFor(null)}>
        <PanelMissing what="team member" />
      </SidePanel>
    )
  ) : null;

  return (
    <WithPanel panel={panel}>
      <div className="max-w-3xl space-y-6">
        <h1 className="text-2xl font-semibold">Team</h1>
        <ul className="card divide-y divide-stone-100">
          {members.map((m) => (
            <li
              key={m.id}
              className={
                m.id === openMember?.id
                  ? "-mx-2 rounded-lg bg-navy-tint px-2"
                  : ""
              }
              aria-current={m.id === openMember?.id || undefined}
            >
              <Link
                href={hrefFor(m.id)}
                scroll={false}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="font-medium hover:underline">
                    {m.user.displayName ?? m.user.email}
                  </p>
                  <p className="text-xs text-stone-500">
                    {m.signsInWithPin ? "Signs in with a PIN" : m.user.email} ·{" "}
                    {m.status}
                    {m.pinLocked && (
                      <span className="ml-1 font-medium text-red-700">
                        · Locked out
                      </span>
                    )}
                  </p>
                </div>
                <span className="text-sm">{m.role.name}</span>
              </Link>
            </li>
          ))}
        </ul>

        {canManage && (
          <section className="space-y-4">
            <nav
              className="flex gap-1 border-b border-stone-200"
              aria-label="Ways to add people"
            >
              {(
                [
                  ["invite", "Invite"],
                  ["add", "Add"],
                ] as const
              ).map(([key, label]) => (
                <Link
                  key={key}
                  href={
                    key === "add"
                      ? `/b/${tenantId}/team?tab=add`
                      : `/b/${tenantId}/team`
                  }
                  aria-current={tab === key ? "page" : undefined}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-teal-700 text-teal-800" : "border-transparent text-stone-500 hover:text-stone-800"}`}
                >
                  {label}
                </Link>
              ))}
            </nav>

            {tab === "invite" ? (
              <ActionForm
                action={inviteMember.bind(null, tenantId)}
                className="card grid gap-3 sm:grid-cols-3"
                secretLabel="Invitation code — send it to the new team member. It expires in 7 days."
              >
                <p className="text-sm text-stone-600 sm:col-span-3">
                  For people with an email address. They make their own account
                  and sign in with email and password.
                </p>
                <input
                  name="email"
                  type="email"
                  placeholder="Email (optional, locks the code to it)"
                  className="input sm:col-span-2"
                />
                <select
                  name="roleId"
                  defaultValue={defaultRole}
                  className="input"
                >
                  {grantable.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button className="btn sm:justify-self-start">
                  Create invitation
                </button>
              </ActionForm>
            ) : (
              <>
                <ActionForm
                  action={addMemberWithPin.bind(null, tenantId)}
                  className="card grid gap-3 sm:grid-cols-3"
                >
                  <p className="text-sm text-stone-600 sm:col-span-3">
                    For people without an email. Give them a starting PIN like
                    1234; the first time they sign in they choose their own.
                    They use it to sign in and to clock in.
                  </p>
                  <label className="text-sm sm:col-span-3">
                    Name
                    <input
                      name="name"
                      required
                      maxLength={100}
                      className="input mt-1"
                    />
                  </label>
                  <label className="text-sm">
                    Role
                    <select
                      name="roleId"
                      defaultValue={defaultRole}
                      className="input mt-1"
                    >
                      {grantable.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    Starting PIN
                    <input
                      name="pin"
                      inputMode="numeric"
                      pattern="\d{4,8}"
                      required
                      placeholder="4 to 8 digits"
                      className="input mt-1"
                    />
                  </label>
                  <button className="btn self-end sm:justify-self-start">
                    Add to team
                  </button>
                </ActionForm>

                <div className="card space-y-3">
                  <div>
                    <h2 className="font-medium">Staff sign-in page</h2>
                    <p className="text-sm text-stone-600">
                      Each location gets its own link. Open it on that
                      location’s computer or tablet and bookmark it: people tap
                      their name, type their PIN, and clock in there.
                    </p>
                  </div>
                  {links.length === 0 && (
                    <p className="text-sm text-stone-500">
                      Add a location first.
                    </p>
                  )}
                  <ul className="divide-y divide-stone-100">
                    {links.map((l) => (
                      <li key={l.locationId} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-medium">{l.name}</p>
                            <p className="text-xs text-stone-500">
                              {l.linkCreatedAt ? "Link is on" : "No link yet"}
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <ActionForm
                              action={createPinLink.bind(
                                null,
                                tenantId,
                                l.locationId,
                              )}
                              secretLabel="Copy this link now; it isn’t shown again. Making a new link stops the old one."
                            >
                              <button className="btn-secondary">
                                {l.linkCreatedAt
                                  ? "Make a new link"
                                  : "Make link"}
                              </button>
                            </ActionForm>
                            {l.linkCreatedAt && (
                              <ActionForm
                                action={removePinLink.bind(
                                  null,
                                  tenantId,
                                  l.locationId,
                                )}
                              >
                                <button className="btn-secondary">
                                  Turn off
                                </button>
                              </ActionForm>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </WithPanel>
  );
}

/** One person in the right-hand panel: their role and status, and help signing in. */
function MemberPanel({
  tenantId,
  member: m,
  closeHref,
  roles,
  canManage,
  canResetPassword,
}: {
  tenantId: string;
  member: Member;
  closeHref: string;
  roles: Role[];
  canManage: boolean;
  canResetPassword: boolean;
}) {
  const grantable = roles.filter((r) => r.key !== "owner");
  return (
    <SidePanel
      title={m.user.displayName ?? m.user.email ?? "Team member"}
      subtitle={
        m.signsInWithPin ? "Signs in with a PIN" : (m.user.email ?? undefined)
      }
      closeHref={closeHref}
    >
      {m.pinLocked && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          Locked out after too many wrong PINs.
        </p>
      )}
      {canManage ? (
        <ActionForm
          key={m.id}
          action={updateMember.bind(null, tenantId, m.id)}
          className="grid gap-3"
        >
          <label className="block text-xs text-stone-500">
            Role
            <select
              name="roleId"
              defaultValue={m.role.id}
              className="input mt-1"
            >
              {(m.signsInWithPin ? grantable : roles).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-stone-500">
            Status
            <select
              name="status"
              defaultValue={m.status}
              className="input mt-1"
            >
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
          </label>
          <button className="btn justify-self-start">Save</button>
        </ActionForm>
      ) : (
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-stone-500">Role</dt>
            <dd className="font-medium">{m.role.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-stone-500">Status</dt>
            <dd className="font-medium capitalize">{m.status}</dd>
          </div>
        </dl>
      )}
      {canManage && m.signsInWithPin && (
        <section className="space-y-2 border-t border-stone-100 pt-4">
          <h3 className="text-sm font-semibold text-stone-700">
            Forgot their PIN or locked out?
          </h3>
          <ActionForm
            key={`pin:${m.id}`}
            action={resetMemberPin.bind(null, tenantId, m.id)}
            className="flex items-center gap-2"
          >
            <input
              name="pin"
              inputMode="numeric"
              pattern="\d{4,8}"
              required
              placeholder="4 to 8 digits"
              aria-label="New starting PIN"
              className="input w-40"
            />
            <button className="btn-secondary">Set a new starting PIN</button>
          </ActionForm>
        </section>
      )}
      {canManage && canResetPassword && (
        <section className="space-y-2 border-t border-stone-100 pt-4">
          <h3 className="text-sm font-semibold text-stone-700">
            Forgot their password?
          </h3>
          <ActionForm
            key={`reset:${m.id}`}
            action={memberResetLink.bind(null, tenantId, m.id)}
            secretLabel="Send this link to them privately. It lets them choose a new password, works once, and expires in 24 hours."
          >
            <button className="btn-secondary">Create a reset link</button>
          </ActionForm>
        </section>
      )}
    </SidePanel>
  );
}
