'use client';

import { useState } from 'react';

/**
 * The business's uploaded logo, or its first letter when there is none (or it can't load).
 * `src` points at the member-only logo route, so only people in the business can fetch it.
 */
export function BusinessMark({ name, src, className }: { name: string; src: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    // eslint-disable-next-line @next/next/no-img-element -- served by our own route with the person's session
    return <img src={src} alt="" onError={() => setFailed(true)} className={`${className} bg-white object-contain`} />;
  }
  return <span className={`${className} flex items-center justify-center font-bold uppercase`}>{name.slice(0, 1)}</span>;
}
