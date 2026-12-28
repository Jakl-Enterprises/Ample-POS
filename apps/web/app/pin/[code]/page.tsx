import Link from 'next/link';
import { Logo } from '@/components/app-shell';
import { api, ApiError } from '@/lib/api';
import { PinForm } from './pin-form';

interface PinPage {
  business: string;
  location: string;
  people: { id: string; name: string; locked: boolean }[];
}

export const metadata = { title: 'Staff sign-in', robots: { index: false, follow: false } };

/** A location's staff sign-in page: tap your name, type your PIN. */
export default async function StaffSignIn({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ u?: string }> }) {
  const { code } = await params;
  const { u } = await searchParams;
  let page: PinPage;
  try {
    page = await api<PinPage>(`/pin/${encodeURIComponent(code)}`, { anonymous: true });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return (
      <main className="mx-auto mt-16 max-w-sm px-4">
        <Logo height={52} />
        <p className="card mt-8 text-sm">{err.status === 404 ? 'This sign-in link isn’t valid any more. Ask a manager for the current one.' : err.message}</p>
      </main>
    );
  }
  const person = page.people.find((p) => p.id === u);

  return (
    <main className="mx-auto mt-12 max-w-lg px-4 pb-12">
      <Logo height={44} />
      <h1 className="mt-6 text-2xl font-semibold">{page.business}</h1>
      <p className="text-stone-600">{page.location} · Staff sign-in</p>

      {person ? (
        <div className="mt-6 space-y-3">
          {person.locked ? (
            <p className="card text-sm text-red-700">Too many wrong PINs. Ask a manager to reset your PIN.</p>
          ) : (
            <PinForm code={code} userId={person.id} name={person.name} />
          )}
          <Link href={`/pin/${code}`} className="text-sm text-stone-600 hover:underline">
            ← Not {person.name}?
          </Link>
        </div>
      ) : (
        <div className="mt-6">
          <p className="mb-3 text-sm text-stone-600">Tap your name.</p>
          {page.people.length === 0 ? (
            <p className="card text-sm">No one here signs in with a PIN yet. A manager can add people on the Team page.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {page.people.map((p) => (
                <li key={p.id}>
                  <Link href={`/pin/${code}?u=${p.id}`} className="card block py-5 text-center font-medium hover:border-teal-600">
                    {p.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </main>
  );
}
