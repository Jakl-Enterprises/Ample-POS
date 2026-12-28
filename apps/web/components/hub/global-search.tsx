'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import type { SearchHit } from '@/lib/search';

const KIND: Record<SearchHit['kind'], { label: string; icon: IconName }> = {
  item: { label: 'Items', icon: 'box' },
  customer: { label: 'Customers', icon: 'users' },
  receipt: { label: 'Receipts', icon: 'receipt' },
  'gift-card': { label: 'Gift cards', icon: 'gift' },
};

/**
 * One search box for items, customers, receipt numbers and gift cards. A USB scanner types into it like a
 * keyboard; the scan button reads a barcode with the camera where the browser can. Matches are listed to pick from.
 */
export function GlobalSearch({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [scanning, setScanning] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits(null);
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/b/${tenantId}/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal });
        const body = (await res.json()) as { hits: SearchHit[] };
        setHits(body.hits ?? []);
        setCursor(0);
        setOpen(true);
      } catch {
        if (!ctl.signal.aborted) setHits([]);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q, tenantId]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const go = (hit: SearchHit) => {
    setOpen(false);
    setQ('');
    router.push(hit.href);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!hits?.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setCursor((c) => Math.min(c + 1, hits.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      go(hits[cursor]!);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={box} className="relative">
      <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3.5 shadow-xs focus-within:border-navy focus-within:ring-3 focus-within:ring-navy/10">
        <Icon name="search" className="h-5 w-5 text-stone-400" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => hits && setOpen(true)}
          onKeyDown={onKey}
          placeholder="Search items, customers, receipts, or scan a barcode…"
          aria-label="Search items, customers, receipts and gift cards"
          role="combobox"
          aria-expanded={open && Boolean(hits)}
          aria-controls={listId}
          aria-autocomplete="list"
          className="min-w-0 flex-1 border-0 bg-transparent py-3 text-[15px] outline-none placeholder:text-stone-400"
        />
        {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-stone-300 border-t-navy" aria-hidden="true" />}
        <button type="button" onClick={() => setScanning(true)} className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-navy" aria-label="Scan a barcode with the camera">
          <Icon name="scan" className="h-5 w-5" />
        </button>
      </div>

      {open && hits && (
        <div id={listId} role="listbox" className="absolute inset-x-0 z-20 mt-2 max-h-[60vh] overflow-y-auto rounded-xl border border-stone-200 bg-white p-1.5 shadow-lg">
          {hits.length === 0 && <p className="px-3 py-3 text-sm text-stone-500">Nothing matches “{q.trim()}”.</p>}
          {(Object.keys(KIND) as SearchHit['kind'][]).map((kind) => {
            const group = hits.filter((h) => h.kind === kind);
            if (!group.length) return null;
            return (
              <div key={kind} className="py-1">
                <p className="px-3 pt-1 pb-1 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">{KIND[kind].label}</p>
                {group.map((h) => {
                  const i = hits.indexOf(h);
                  return (
                    <button
                      key={`${h.kind}-${h.id}`}
                      type="button"
                      role="option"
                      aria-selected={i === cursor}
                      onMouseEnter={() => setCursor(i)}
                      onClick={() => go(h)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${i === cursor ? 'bg-navy-tint' : ''}`}
                    >
                      <Icon name={KIND[kind].icon} className="h-4 w-4 text-brand" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-stone-900">{h.title}</span>
                        {h.detail && <span className="block truncate text-xs text-stone-500">{h.detail}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {scanning && (
        <CameraScan
          onClose={() => setScanning(false)}
          onCode={(code) => {
            setScanning(false);
            setQ(code);
          }}
        />
      )}
    </div>
  );
}

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => Detector;
  }
}

/** Reads one barcode with the camera, using the browser's built-in barcode reader. */
function CameraScan({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  // The latest callback, so the camera isn't restarted each time the page re-renders.
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    dialog.current?.showModal();
    if (!window.BarcodeDetector) {
      setError('This browser can’t read barcodes with the camera. Use a USB scanner, or type the number.');
      return;
    }
    const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        video.current!.srcObject = stream;
        await video.current!.play();
        const tick = async () => {
          if (stopped) return;
          const codes = await detector.detect(video.current!).catch(() => []);
          if (codes[0]?.rawValue) return found.current(codes[0].rawValue);
          timer = setTimeout(tick, 200);
        };
        void tick();
      } catch {
        setError('The camera couldn’t be opened. Allow camera access for this site, or use a USB scanner.');
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <dialog ref={dialog} onClose={onClose} className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-stone-200 p-0 shadow-xl backdrop:bg-stone-900/40">
      <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-5 py-3">
        <h2 className="font-semibold text-navy">Scan a barcode</h2>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200" aria-label="Close">
          <Icon name="close" className="h-4 w-4" />
        </button>
      </div>
      <div className="p-5">
        {error ? (
          <p className="text-sm text-stone-700">{error}</p>
        ) : (
          <>
            <video ref={video} muted playsInline className="aspect-video w-full rounded-lg bg-stone-900 object-cover" />
            <p className="mt-3 text-sm text-stone-500">Hold the barcode inside the frame.</p>
          </>
        )}
      </div>
    </dialog>
  );
}
