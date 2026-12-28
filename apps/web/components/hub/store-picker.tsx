'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { storeCookie } from './store-cookie';


export function StorePicker({ tenantId, stores, value }: { tenantId: string; stores: { id: string; name: string }[]; value: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-sm text-stone-600">
      <span className="sr-only sm:not-sr-only">Store</span>
      <select
        className="input w-auto py-1.5"
        value={value}
        disabled={pending}
        onChange={(e) => {
          document.cookie = `${storeCookie(tenantId)}=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
          start(() => router.refresh());
        }}
      >
        <option value="">All stores</option>
        {stores.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}
