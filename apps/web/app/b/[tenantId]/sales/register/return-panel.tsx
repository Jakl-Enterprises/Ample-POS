'use client';

import Link from 'next/link';
import { parseReceiptBarcode } from '@pos/receipts';
import { useEffect, useState, useTransition, type FormEvent } from 'react';
import { PAYMENT_METHOD_LABELS, type Sale } from '@/lib/types';
import { findReceipt } from '../../sales-actions';
import { RefundForm } from '../[saleId]/refund-form';

interface Props {
  tenantId: string;
  money: (minor: number) => string;
  /** A receipt barcode scanned at the register: look that receipt up. */
  scan?: { receipt: number; at: number } | null;
  onClose: () => void;
}

/**
 * A return at the register: find the sale by the number on its receipt, choose
 * what comes back, and refund it to how it was paid (cash from this register,
 * cards back to the card, Interac debit on the reader).
 */
export function ReturnPanel({ tenantId, money, scan, onClose }: Props) {
  const [receipt, setReceipt] = useState('');
  const [sale, setSale] = useState<Sale | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, startTransition] = useTransition();

  const load = (n: number, refunded = false) =>
    startTransition(async () => {
      setError('');
      if (!refunded) setNotice('');
      const r = await findReceipt(tenantId, n);
      if (r.ok) {
        setSale(r.data);
        if (refunded) setNotice(`Refund recorded on receipt #${n}.`);
      }
      else {
        setSale(null);
        setError(r.error);
      }
    });

  useEffect(() => {
    if (!scan) return;
    setReceipt(String(scan.receipt));
    load(scan.receipt);
    // Each scan (a new `at`) looks the receipt up again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scan?.at]);

  const find = (e: FormEvent) => {
    e.preventDefault();
    // A typed number, "#1042", or the barcode on the receipt scanned here.
    const n = parseReceiptBarcode(receipt) ?? Number(receipt.trim().replace(/^#/, ''));
    if (!Number.isInteger(n) || n < 1) return setError('Enter or scan the receipt number, like 1042');
    load(n);
  };

  const refundable = sale ? sale.lines.filter((l) => l.quantity > l.refundedQuantity) : [];
  const paidBy = sale
    ? [...new Set(sale.payments.filter((p) => p.status === 'succeeded').map((p) => PAYMENT_METHOD_LABELS[p.method]))].join(', ')
    : '';

  return (
    <section className="card space-y-3" aria-label="Return">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">Return items</h2>
        <button type="button" className="text-sm text-stone-500 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>
      <form onSubmit={find} className="flex gap-2">
        <input
          className="input"
          inputMode="numeric"
          value={receipt}
          onChange={(e) => setReceipt(e.target.value)}
          placeholder="Scan the receipt, or type its number"
          aria-label="Receipt number"
          autoFocus
        />
        <button className="btn-secondary whitespace-nowrap" disabled={pending}>
          Find receipt
        </button>
      </form>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {notice && <p className="text-sm text-teal-700">{notice}</p>}

      {sale && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-medium">Receipt #{sale.receiptNumber}</span>
            <span className="text-stone-500">
              {new Date(sale.completedAt ?? sale.createdAt).toLocaleDateString()} · {money(sale.totalMinor)}
              {paidBy && ` · paid by ${paidBy}`}
              {sale.customer && ` · ${sale.customer.name}`}
              {sale.refundedMinor > 0 && ` · ${money(sale.refundedMinor)} refunded so far`}
            </span>
          </div>
          {sale.status !== 'completed' ? (
            <p className="text-sm text-stone-600">This sale was {sale.status === 'voided' ? 'voided' : 'never completed'}, so there is nothing to return.</p>
          ) : refundable.length === 0 ? (
            <p className="text-sm text-stone-600">Everything on this receipt has already been refunded.</p>
          ) : (
            <RefundForm
              key={sale.id}
              tenantId={tenantId}
              saleId={sale.id}
              currency={sale.currency}
              lines={refundable.map((l) => ({
                id: l.id,
                description: l.description,
                detail: `${money(Math.round(l.totalMinor / l.quantity))} each`,
                remaining: l.quantity - l.refundedQuantity,
              }))}
              onDone={() => sale.receiptNumber && load(sale.receiptNumber, true)}
            />
          )}
          <Link href={`/b/${tenantId}/sales/${sale.id}`} className="text-sm text-stone-500 hover:underline">
            Open the sale
          </Link>
        </div>
      )}
    </section>
  );
}
