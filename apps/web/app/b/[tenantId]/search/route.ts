import { NextResponse } from 'next/server';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { SearchHit } from '@/lib/search';
import type { CurrentTenant } from '@/lib/types';

const LIMIT = 6;

/**
 * The global search: items (name, SKU, barcode), customers (name, email, phone), receipt numbers and gift
 * cards, at once. Each kind comes from its own API with the person's sign-in, so they only find what their
 * role and the business's tools let them see; a kind they can't open is left out.
 */
export async function GET(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ hits: [] });
  const base = `/b/${tenantId}`;
  const enc = encodeURIComponent(q);
  const soft = <T,>(p: Promise<T>): Promise<T | null> =>
    p.catch((err) => {
      if (err instanceof ApiError) return null;
      throw err;
    });

  const current = await soft(api<CurrentTenant>('/tenant', { tenantId }));
  if (!current) return NextResponse.json({ hits: [] }, { status: 403 });
  const money = (minor: number) => formatMoney(minor, current.tenant.currency);
  const on = (m: string) => current.enabledModules.includes(m);
  const digits = /^\d{1,15}$/.test(q);
  const codeLike = /^[A-Za-z0-9-]{4,}$/.test(q);

  type Product = { id: string; name: string; variants: { id: string; name: string; sku: string | null; priceMinor: number; barcodes: string[] }[] };
  type Customer = { id: string; name: string; email: string | null; phone: string | null };
  type Receipt = { source: 'ample' | 'imported'; id: string; at: string; receipt: string | null; customerName: string | null; totalMinor: number };
  type Card = { id: string; code: string; status: string; balanceMinor: number };

  const [products, customers, receipts, cards] = await Promise.all([
    on('catalog') ? soft(api<{ products: Product[] }>(`/catalog/products?search=${enc}&limit=${LIMIT}`, { tenantId })) : null,
    on('customers') ? soft(api<Customer[]>(`/customers?search=${enc}&limit=${LIMIT}`, { tenantId })) : null,
    on('pos') && digits ? soft(api<{ rows: Receipt[] }>(`/sales-history?q=${enc}&limit=${LIMIT}`, { tenantId })) : null,
    on('gift-cards') && codeLike ? soft(api<Card[]>(`/gift-cards?search=${enc}&limit=${LIMIT}`, { tenantId })) : null,
  ]);

  const hits: SearchHit[] = [];
  for (const p of products?.products ?? []) {
    // The variant the search matched (by barcode or SKU), or the first.
    const v = p.variants.find((x) => x.barcodes.includes(q) || x.sku?.toLowerCase() === q.toLowerCase()) ?? p.variants[0];
    hits.push({
      kind: 'item',
      id: p.id,
      title: v && p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name,
      detail: [v?.sku, v ? money(v.priceMinor) : null].filter(Boolean).join(' · '),
      // Opens the item beside the product list, in the editing panel.
      href: `${base}/catalog?open=${p.id}`,
    });
  }
  for (const c of customers ?? []) {
    hits.push({ kind: 'customer', id: c.id, title: c.name, detail: [c.email, c.phone].filter(Boolean).join(' · '), href: `${base}/customers?open=${c.id}` });
  }
  for (const r of (receipts?.rows ?? []).filter((r) => r.receipt === q)) {
    hits.push({
      kind: 'receipt',
      id: r.id,
      title: `Receipt #${r.receipt}`,
      detail: [new Date(r.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), r.customerName, money(r.totalMinor)]
        .filter(Boolean)
        .join(' · '),
      href: r.source === 'ample' ? `${base}/sales/${r.id}` : `${base}/sales-history/imported/${r.id}`,
    });
  }
  for (const g of cards ?? []) {
    hits.push({ kind: 'gift-card', id: g.id, title: `Gift card ${g.code}`, detail: `${money(g.balanceMinor)} · ${g.status}`, href: `${base}/gift-cards/${g.id}` });
  }
  return NextResponse.json({ hits }, { headers: { 'Cache-Control': 'private, no-store' } });
}
