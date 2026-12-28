import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { api, authConfig } from '@/lib/api';
import { can, type CurrentTenant, type Member, type Role } from '@/lib/types';
import { inviteMember, memberResetLink, updateMember } from '../actions';
import { addMemberWithPin, createPinLink, removePinLink, resetMemberPin } from '../team-actions';

interface PinLink {
  locationId: string;
  name: string;
  linkCreatedAt: string | null;
}

export default async function TeamPage({ params, searchParams }: { params: Promise<{ tenantId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { tenantId } = await params;
  const tab = (await searchParams).tab === 'add' ? 'add' : 'invite';
  const [current, members, roles, config, me] = await Promise.all([
    api<CurrentTenant>('/tenant', { tenantId }),
    api<Member[]>('/members', { tenantId }),
    api<Role[]>('/roles', { tenantId }),
    authConfig(),
    api<{ user: { id: string } }>('/me'),
  ]);
  const canManage = can(current.membership.permissions, 'members.manage');
  const links = canManage && tab === 'add' ? await api<PinLink[]>('/pin-links', { tenantId }) : [];
  const grantable = roles.filter((r) => r.key !== 'owner');
  const defaultRole = roles.find((r) => r.key === 'staff')?.id;

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Team</h1>
      <ul className="card divide-y divide-stone-100">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">{m.user.displayName ?? m.user.email}</p>
              <p className="text-xs text-stone-500">
                {m.signsInWithPin ? 'Signs in with a PIN' : m.user.email} · {m.status}
                {m.pinLocked && <span className="ml-1 font-medium text-red-700">· Locked out</span>}
              </p>
            </div>
            {canManage ? (
              <ActionForm action={updateMember.bind(null, tenantId, m.id)} className="flex items-center gap-2">
                <select name="roleId" defaultValue={m.role.id} className="input w-36">
                  {(m.signsInWithPin ? grantable : roles).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <select name="status" defaultValue={m.status} className="input w-32">
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
                <button className="btn-secondary">Save</button>
              </ActionForm>
            ) : (
              <span className="text-sm">{m.role.name}</span>
            )}
            {canManage && m.signsInWithPin && (
              <details className="w-full text-xs">
                <summary className="cursor-pointer text-stone-500 hover:underline">Forgot their PIN or locked out? Set a new starting PIN</summary>
                <ActionForm action={resetMemberPin.bind(null, tenantId, m.id)} className="mt-2 flex items-center gap-2">
                  <input name="pin" inputMode="numeric" pattern="\d{4,8}" required placeholder="4 to 8 digits" aria-label="New starting PIN" className="input w-36" />
                  <button className="btn-secondary">Set PIN</button>
                </ActionForm>
              </details>
            )}
            {canManage && !m.signsInWithPin && config.mode === 'password' && m.user.id !== me.user.id && (
              <ActionForm
                action={memberResetLink.bind(null, tenantId, m.id)}
                className="w-full"
                secretLabel="Send this link to them privately. It lets them choose a new password, works once, and expires in 24 hours."
              >
                <button className="text-xs text-stone-500 hover:underline">Forgot their password? Create a reset link</button>
              </ActionForm>
            )}
          </li>
        ))}
      </ul>

      {canManage && (
        <section className="space-y-4">
          <nav className="flex gap-1 border-b border-stone-200" aria-label="Ways to add people">
            {(
              [
                ['invite', 'Invite'],
                ['add', 'Add'],
              ] as const
            ).map(([key, label]) => (
              <Link
                key={key}
                href={key === 'add' ? `/b/${tenantId}/team?tab=add` : `/b/${tenantId}/team`}
                aria-current={tab === key ? 'page' : undefined}
                className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? 'border-teal-700 text-teal-800' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
              >
                {label}
              </Link>
            ))}
          </nav>

          {tab === 'invite' ? (
            <ActionForm
              action={inviteMember.bind(null, tenantId)}
              className="card grid gap-3 sm:grid-cols-3"
              secretLabel="Invitation code — send it to the new team member. It expires in 7 days."
            >
              <p className="text-sm text-stone-600 sm:col-span-3">For people with an email address. They make their own account and sign in with email and password.</p>
              <input name="email" type="email" placeholder="Email (optional, locks the code to it)" className="input sm:col-span-2" />
              <select name="roleId" defaultValue={defaultRole} className="input">
                {grantable.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <button className="btn sm:justify-self-start">Create invitation</button>
            </ActionForm>
          ) : (
            <>
              <ActionForm action={addMemberWithPin.bind(null, tenantId)} className="card grid gap-3 sm:grid-cols-3">
                <p className="text-sm text-stone-600 sm:col-span-3">
                  For people without an email. Give them a starting PIN like 1234; the first time they sign in they choose their own. They use it to sign in and to clock in.
                </p>
                <label className="text-sm sm:col-span-3">
                  Name
                  <input name="name" required maxLength={100} className="input mt-1" />
                </label>
                <label className="text-sm">
                  Role
                  <select name="roleId" defaultValue={defaultRole} className="input mt-1">
                    {grantable.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-sm">
                  Starting PIN
                  <input name="pin" inputMode="numeric" pattern="\d{4,8}" required placeholder="4 to 8 digits" className="input mt-1" />
                </label>
                <button className="btn self-end sm:justify-self-start">Add to team</button>
              </ActionForm>

              <div className="card space-y-3">
                <div>
                  <h2 className="font-medium">Staff sign-in page</h2>
                  <p className="text-sm text-stone-600">
                    Each location gets its own link. Open it on that location’s computer or tablet and bookmark it: people tap their name, type their PIN, and clock in there.
                  </p>
                </div>
                {links.length === 0 && <p className="text-sm text-stone-500">Add a location first.</p>}
                <ul className="divide-y divide-stone-100">
                  {links.map((l) => (
                    <li key={l.locationId} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-medium">{l.name}</p>
                          <p className="text-xs text-stone-500">{l.linkCreatedAt ? 'Link is on' : 'No link yet'}</p>
                        </div>
                        <div className="flex gap-2">
                          <ActionForm action={createPinLink.bind(null, tenantId, l.locationId)} secretLabel="Copy this link now; it isn’t shown again. Making a new link stops the old one.">
                            <button className="btn-secondary">{l.linkCreatedAt ? 'Make a new link' : 'Make link'}</button>
                          </ActionForm>
                          {l.linkCreatedAt && (
                            <ActionForm action={removePinLink.bind(null, tenantId, l.locationId)}>
                              <button className="btn-secondary">Turn off</button>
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
  );
}
