'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { recordVisit } from '@/app/b/[tenantId]/quick-links-actions';

/** Tells the server which page this person opened, once per page change, so the dashboard can rank their quick actions. */
export function VisitTracker({ tenantId, base }: { tenantId: string; base: string }) {
  const pathname = usePathname();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!pathname.startsWith(base)) return;
    const path = pathname.slice(base.length) || '/';
    if (path === '/' || path === last.current) return;
    last.current = path;
    void recordVisit(tenantId, path);
  }, [pathname, base, tenantId]);
  return null;
}
