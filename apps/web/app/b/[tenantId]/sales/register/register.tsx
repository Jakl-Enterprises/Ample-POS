'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from 'react';
import { formatMoney, parseMoney } from '@/lib/money';
import { estimateCustomerDiscount, estimateLine, formatPercent } from '@/lib/pricing';
import { PAYMENT_METHOD_LABELS, rewardLabel, type Reward, type Sale } from '@/lib/types';
import { emailReceiptToCustomer, type CustomerPick } from '../../customer-actions';
import { enrollAtRegister, redeemReward, removeReward } from '../../loyalty-actions';
import {
  cancelPayment,
  cardStep,
  createSale,
  customerAccounts,
  customerPricing,
  discardHeldSale,
  findProducts,
  heldSales,
  holdSale,
  payCash,
  payFromAccount,
  payGiftCard,
  resumeHeldSale,
  startCard,
  voidSale,
  type CardReaderChoice,
  type CatalogHit,
  type CustomerPricing,
  type HeldLine,
  type HeldSaleSummary,
} from '../../sales-actions';
import { CustomerPicker } from '../customer-picker';
import { HeldSalesPanel } from './held-sales';
import { parseReceiptBarcode } from '@pos/receipts';
import { ReturnPanel } from './return-panel';
import { QuickKeysPanel } from './quick-keys';

interface CartLine extends CatalogHit {
  /** The variant id, or a made-up key for a custom item. */
  key: string;
  quantity: number;
  discountMinor: number;
  /** Not in the catalog: label and priceMinor are what the cashier typed. */
  custom?: boolean;
  /** A price the cashier typed for a catalog item, in place of the catalog or level price. */
  override?: number;
}

interface Props {
  tenantId: string;
  sessionId: string;
  currency: string;
  taxRateBps: number;
  canDiscount: boolean;
  /** May ring up custom items and change prices (pos.price_override). */
  canOverride: boolean;
  /** May refund: shows Return, to refund items from a past receipt. */
  canRefund: boolean;
  /** May add, remove and reorder the register's product buttons (`catalog.manage`). */
  canEditButtons: boolean;
  /** True when payments go to the simulated processor, so the screen offers approve/decline. */
  simulatedReader: boolean;
  /** The Customers tool is on and this cashier may use it. */
  customers: boolean;
  /** The Gift cards tool is on: sell them, and take them as payment. */
  giftCards: boolean;
}

/** A gift card being sold on this sale: a printed card's code, or blank to make one up. */
interface GiftCardLine {
  key: string;
  code: string;
  amountMinor: number;
}

/** How often to ask the processor about a card payment while waiting on the reader. */
const CARD_POLL_MS = 2000;

export function Register({ tenantId, sessionId, currency, taxRateBps, canDiscount, canOverride, canRefund, canEditButtons, simulatedReader, customers, giftCards }: Props) {
  const money = (minor: number) => formatMoney(minor, currency);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [sale, setSale] = useState<Sale | null>(null);
  const [change, setChange] = useState<number | null>(null);
  const [tendered, setTendered] = useState('');
  const [error, setError] = useState('');
  const [customer, setCustomer] = useState<CustomerPick | null>(null);
  const [cards, setCards] = useState<GiftCardLine[]>([]);
  const [cardForm, setCardForm] = useState<{ amount: string; code: string } | null>(null);
  const [giftCode, setGiftCode] = useState('');
  const [receiptSent, setReceiptSent] = useState(false);
  // The picked customer's balances, and a payment on their charge account added to the cart.
  const [owed, setOwed] = useState<{ storeCreditMinor: number; chargeMinor: number; chargeLimitMinor: number | null } | null>(null);
  const [accountPay, setAccountPay] = useState<number | null>(null);
  const [accountPayInput, setAccountPayInput] = useState('');
  // The picked customer's price level and discount, for the cart's preview.
  const [pricing, setPricing] = useState<CustomerPricing | null>(null);
  // Helcim: the readers to pick from when the store has several, and the one picked last (reused for the next sales).
  const [readerChoice, setReaderChoice] = useState<CardReaderChoice[] | null>(null);
  const [readerId, setReaderId] = useState<string | undefined>(undefined);
  // Sales parked at this location; the hold form's label (null while it's closed).
  const [held, setHeld] = useState<HeldSaleSummary[]>([]);
  const [showHeld, setShowHeld] = useState(false);
  const [showReturn, setShowReturn] = useState(false);
  // A receipt barcode scanned into the search box: opens Return with that receipt.
  const [returnScan, setReturnScan] = useState<{ receipt: number; at: number } | null>(null);
  const [holdLabel, setHoldLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  // A resumed sale's payment on account, put back once the customer's balances have reloaded.
  const restoreAccountPay = useRef<number | null>(null);
  const [pending, startTransition] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);

  const run = <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, onData: (data: T) => void) =>
    startTransition(async () => {
      setError('');
      setNotice('');
      const result = await fn();
      if (result.ok) onData(result.data);
      else setError(result.error);
    });

  // Each line at the customer's prices: their level's price where the item has one, then their discount % after the cashier's.
  const priced = useMemo(
    () =>
      cart.map((l) => {
        const level = l.custom || l.override !== undefined ? undefined : pricing?.prices[l.variantId];
        const unit = l.override ?? level ?? l.priceMinor;
        const gross = unit * l.quantity;
        const customerDiscount = estimateCustomerDiscount(gross - Math.min(l.discountMinor, gross), pricing?.discountBps ?? null);
        return { ...l, unit, gross, onLevel: level !== undefined, customerDiscount };
      }),
    [cart, pricing],
  );

  const estimate = useMemo(() => {
    const lines = priced.map((l) => estimateLine(l.unit, l.quantity, Math.min(l.discountMinor + l.customerDiscount, l.gross), taxRateBps));
    return {
      subtotal: priced.reduce((n, l) => n + l.gross, 0),
      discount: priced.reduce((n, l) => n + l.discountMinor, 0),
      customerDiscount: priced.reduce((n, l) => n + l.customerDiscount, 0),
      tax: lines.reduce((n, l) => n + l.taxMinor, 0),
      // Gift cards aren't taxed.
      total: lines.reduce((n, l) => n + l.totalMinor, 0) + cards.reduce((n, c) => n + c.amountMinor, 0) + (accountPay ?? 0),
      cards: cards.reduce((n, c) => n + c.amountMinor, 0),
    };
  }, [priced, cards, accountPay, taxRateBps]);

  // The customer's prices for what's in the cart.
  const cartKey = cart
    .filter((l) => !l.custom)
    .map((l) => l.variantId)
    .sort()
    .join(',');
  useEffect(() => {
    if (!customer) return setPricing(null);
    let live = true;
    customerPricing(tenantId, customer.id, cartKey ? cartKey.split(',') : []).then((r) => live && setPricing(r.ok ? r.data : null));
    return () => {
      live = false;
    };
  }, [customer, cartKey, tenantId]);

  // Look up what the customer has on account; a payment on account belongs to them alone.
  useEffect(() => {
    setAccountPay(restoreAccountPay.current);
    restoreAccountPay.current = null;
    setAccountPayInput('');
    setOwed(null);
    if (!customer) return;
    let live = true;
    customerAccounts(tenantId, customer.id).then((r) => live && r.ok && setOwed(r.data));
    return () => {
      live = false;
    };
  }, [customer, tenantId]);

  const add = (hit: CatalogHit) => {
    setCart((c) => {
      const existing = c.find((l) => l.key === hit.variantId);
      return existing ? c.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l)) : [...c, { ...hit, key: hit.variantId, quantity: 1, discountMinor: 0 }];
    });
    setHits([]);
    setQuery('');
    searchRef.current?.focus();
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    const scanned = parseReceiptBarcode(query);
    if (scanned !== null) {
      setQuery('');
      if (!canRefund) return setError(`That’s the barcode on receipt #${scanned}. Ask a manager to do the return.`);
      setError('');
      setShowReturn(true);
      setReturnScan({ receipt: scanned, at: Date.now() });
      return;
    }
    run(
      () => findProducts(tenantId, query),
      (found) => {
        // A barcode scan or exact SKU adds straight to the cart.
        if (found.length === 1) add(found[0]!);
        else if (!found.length) setError(`Nothing matches “${query}”`);
        else setHits(found);
      },
    );
  };

  const update = (key: string, patch: Partial<CartLine>) =>
    setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)).filter((l) => l.quantity > 0));

  // Custom item form, and the line whose price is being changed.
  const [customForm, setCustomForm] = useState<{ description: string; price: string; quantity: string } | null>(null);
  const [priceEdit, setPriceEdit] = useState<{ key: string; value: string } | null>(null);

  const addCustom = (e: FormEvent) => {
    e.preventDefault();
    if (!customForm) return;
    const description = customForm.description.trim();
    const price = parseMoney(customForm.price);
    const quantity = Number(customForm.quantity || '1');
    if (!description) return setError('Describe the custom item');
    if (price === null) return setError('Enter the custom item’s price, like 12.50');
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) return setError('Quantity must be a whole number from 1');
    setError('');
    setCart((c) => [
      ...c,
      { key: `custom:${crypto.randomUUID()}`, variantId: '', label: description.slice(0, 120), sku: null, priceMinor: price, quantity, discountMinor: 0, custom: true },
    ]);
    setCustomForm(null);
    searchRef.current?.focus();
  };

  const savePrice = (l: CartLine) => {
    if (!priceEdit) return;
    const v = parseMoney(priceEdit.value);
    if (v === null) return setError(`Enter a price for ${l.label}, like 12.50`);
    setError('');
    if (l.custom) update(l.key, { priceMinor: v, discountMinor: 0 });
    // Typing the catalog price back puts the line back on normal pricing.
    else update(l.key, { override: v === l.priceMinor ? undefined : v, discountMinor: 0 });
    setPriceEdit(null);
  };

  const refreshHeld = () => heldSales(tenantId).then((r) => r.ok && setHeld(r.data));
  useEffect(() => {
    // Load once; the list refreshes after each hold, resume or discard, and when opened.
    heldSales(tenantId).then((r) => r.ok && setHeld(r.data));
  }, [tenantId]);

  const cartLines = (): HeldLine[] => [
    ...cart.map((l) =>
      l.custom
        ? { custom: { description: l.label, unitPriceMinor: l.priceMinor, quantity: l.quantity, discountMinor: l.discountMinor } }
        : { variantId: l.variantId, quantity: l.quantity, discountMinor: l.discountMinor, ...(l.override !== undefined ? { unitPriceMinor: l.override } : {}) },
    ),
    ...cards.map((c) => ({ giftCard: { code: c.code.trim() || undefined, amountMinor: c.amountMinor } })),
    ...(accountPay ? [{ accountPayment: { amountMinor: accountPay } }] : []),
  ];

  const clearCart = () => {
    setCart([]);
    setCards([]);
    setAccountPay(null);
  };

  const hold = (e: FormEvent) => {
    e.preventDefault();
    run(
      () => holdSale(tenantId, { label: holdLabel?.trim() || undefined, customerId: customer?.id ?? null, lines: cartLines() }),
      () => {
        clearCart();
        setCustomer(null);
        setHoldLabel(null);
        setNotice('Sale held. Find it under Held sales.');
        refreshHeld();
        searchRef.current?.focus();
      },
    );
  };

  const resume = (id: string) =>
    run(
      () => resumeHeldSale(tenantId, id),
      (r) => {
        setCart(r.items);
        setCards(r.giftCards.map((g) => ({ key: crypto.randomUUID(), code: g.code ?? '', amountMinor: g.amountMinor })));
        restoreAccountPay.current = r.accountPaymentMinor;
        setCustomer(r.customer);
        setShowHeld(false);
        setNotice(
          r.dropped
            ? `Resumed. ${r.dropped} ${r.dropped === 1 ? 'line is' : 'lines are'} no longer available and ${r.dropped === 1 ? 'was' : 'were'} left out.`
            : `Resumed${r.label ? ` “${r.label}”` : ''}.`,
        );
        refreshHeld();
      },
    );

  const discard = (id: string) =>
    run(
      () => discardHeldSale(tenantId, id),
      () => {
        setNotice('Held sale discarded.');
        refreshHeld();
      },
    );


  const charge = () =>
    run(
      () =>
        createSale(tenantId, {
          id: crypto.randomUUID(),
          registerSessionId: sessionId,
          lines: cartLines(),
          customerId: customer?.id ?? null,
        }),
      (s) => {
        setSale(s);
        setTendered('');
        setChange(null);
      },
    );

  const pendingCard = sale?.payments.find((p) => p.method === 'card' && p.status === 'pending');

  const chargeCard = (saleId: string, amountMinor: number, reader?: string) =>
    startTransition(async () => {
      setError('');
      const result = await startCard(tenantId, saleId, crypto.randomUUID(), amountMinor, reader);
      if (result.ok) {
        setReaderChoice(null);
        if (reader) setReaderId(reader);
        setSale(result.data.sale);
      } else if (result.readers) {
        setReaderChoice(result.readers);
      } else {
        // A reader picked earlier may have been removed: ask again next time.
        if (reader) setReaderId(undefined);
        setError(result.error);
      }
    });

  // While a card is on the reader, keep asking the processor how it went.
  useEffect(() => {
    if (!sale || !pendingCard || simulatedReader) return;
    const timer = setInterval(async () => {
      const result = await cardStep(tenantId, sale.id, pendingCard.id, 'sync');
      if (result.ok) setSale(result.data);
    }, CARD_POLL_MS);
    return () => clearInterval(timer);
  }, [sale, pendingCard, simulatedReader, tenantId]);

  const newSale = () => {
    setSale(null);
    setCart([]);
    setCards([]);
    setCardForm(null);
    setCustomer(null);
    setReceiptSent(false);
    setChange(null);
    setError('');
    searchRef.current?.focus();
  };

  const quickCash = sale ? [...new Set([sale.dueMinor, ...[500, 1000, 2000, 5000, 10000].map((n) => Math.ceil(sale.dueMinor / n) * n)])].slice(0, 4) : [];

  // Receipt ---------------------------------------------------------------------
  if (sale?.status === 'completed' || sale?.status === 'voided') {
    return (
      <div className="card max-w-md space-y-3">
        <h2 className="text-xl font-semibold">{sale.status === 'completed' ? `Transaction #${sale.receiptNumber} complete` : 'Transaction voided'}</h2>
        {change !== null && change > 0 && <p className="rounded-md bg-amber-50 p-3 text-lg font-semibold">Change due: {money(change)}</p>}
        <SaleTotals sale={sale} money={money} />
        {sale.status === 'completed' &&
          sale.lines
            .filter((l) => l.kind === 'gift_card')
            .map((l) => (
              <p key={l.id} className="rounded-md bg-teal-50 p-3 text-sm">
                <strong>{l.description}</strong> now holds {money(l.totalMinor)} more. The code is on the receipt.
              </p>
            ))}
        {sale.status === 'completed' && sale.rewards?.notifyEarned && sale.rewards.earned.length > 0 && (
          <p className="rounded-md bg-teal-50 p-3 text-sm">
            {sale.customer!.name} earned{' '}
            <strong>
              {sale.rewards.earned.length === 1 ? 'a reward' : `${sale.rewards.earned.length} rewards`}: {sale.rewards.earned.map((r) => rewardLabel(r, money)).join(', ')}
            </strong>
            {sale.rewards.earned.some((r) => !r.usable) ? '. It can be used from their next visit.' : '.'}
          </p>
        )}
        {sale.status === 'completed' && sale.customer?.email && (
          <div className="text-sm">
            {receiptSent ? (
              <p className="text-teal-700">Receipt sent to {sale.customer.email}.</p>
            ) : (
              <button
                className="btn-secondary"
                disabled={pending}
                onClick={() =>
                  run(
                    () => emailReceiptToCustomer(tenantId, sale.id),
                    () => setReceiptSent(true),
                  )
                }
              >
                Email receipt to {sale.customer.email}
              </button>
            )}
            {error && <p className="mt-1 text-red-700">{error}</p>}
          </div>
        )}
        <div className="flex gap-2">
          <button className="btn" onClick={newSale} autoFocus>
            New sale
          </button>
          {sale.status === 'completed' && (
            <Link className="btn-secondary" href={`/b/${tenantId}/sales/${sale.id}`}>
              View receipt
            </Link>
          )}
        </div>
      </div>
    );
  }

  // Payment ---------------------------------------------------------------------
  if (sale) {
    return (
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-medium">Order</h2>
            {sale.customer && <span className="text-sm text-stone-500">for {sale.customer.name}</span>}
          </div>
          <SaleTotals sale={sale} money={money} />
        </div>
        <div className="card space-y-4">
          {/* Includes any card still on the reader: the customer hasn't paid that yet. */}
          <p className="text-3xl font-semibold tabular-nums">{money(sale.totalMinor - sale.paidMinor)} due</p>
          {error && <p className="text-sm text-red-700">{error}</p>}

          {pendingCard ? (
            <div className="space-y-3 rounded-md border border-sky-200 bg-sky-50 p-4">
              <p className="font-medium">Waiting for card: {money(pendingCard.amountMinor)}</p>
              {pendingCard.lastError && <p className="text-sm text-red-700">{pendingCard.lastError} Ask for another card or cancel.</p>}
              {simulatedReader && (
                <div className="flex gap-2">
                  <button className="btn" disabled={pending} onClick={() => run(() => cardStep(tenantId, sale.id, pendingCard.id, 'approve'), setSale)}>
                    Simulate approved card
                  </button>
                  <button
                    className="btn-secondary"
                    disabled={pending}
                    onClick={() => run(() => cardStep(tenantId, sale.id, pendingCard.id, 'decline'), setSale)}
                  >
                    Simulate decline
                  </button>
                </div>
              )}
              <button className="btn-secondary" disabled={pending} onClick={() => run(() => cardStep(tenantId, sale.id, pendingCard.id, 'cancel'), setSale)}>
                Cancel card payment
              </button>
            </div>
          ) : (
            <>
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const amount = parseMoney(tendered);
                  if (!amount) return setError('Enter the cash received, like 20.00');
                  run(
                    () => payCash(tenantId, sale.id, crypto.randomUUID(), amount),
                    (r) => {
                      setSale(r.sale);
                      setChange(r.payment.changeMinor ?? 0);
                      setTendered('');
                    },
                  );
                }}
              >
                <label className="block text-sm font-medium">Cash received</label>
                <div className="flex gap-2">
                  <input
                    className="input max-w-40"
                    inputMode="decimal"
                    value={tendered}
                    onChange={(e) => setTendered(e.target.value)}
                    placeholder="0.00"
                    autoFocus
                  />
                  <button className="btn" disabled={pending}>
                    Take cash
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {quickCash.map((n) => (
                    <button type="button" key={n} className="btn-secondary" onClick={() => setTendered((n / 100).toFixed(2))}>
                      {money(n)}
                    </button>
                  ))}
                </div>
              </form>
              <button className="btn w-full" disabled={pending || sale.dueMinor === 0} onClick={() => chargeCard(sale.id, sale.dueMinor, readerId)}>
                Charge {money(sale.dueMinor)} to card
              </button>
              {readerChoice && (
                <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-3">
                  <p className="text-sm font-medium">Which card reader?</p>
                  <div className="flex flex-wrap gap-2">
                    {readerChoice.map((r) => (
                      <button key={r.id} className="btn-secondary" disabled={pending} onClick={() => chargeCard(sale.id, sale.dueMinor, r.id)}>
                        {r.name} <span className="font-mono text-xs text-stone-500">{r.code}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {giftCards && (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!giftCode.trim()) return setError('Enter or scan the gift card code');
                    run(
                      () => payGiftCard(tenantId, sale.id, crypto.randomUUID(), giftCode),
                      (r) => {
                        setSale(r.sale);
                        setGiftCode('');
                      },
                    );
                  }}
                >
                  <input className="input" value={giftCode} onChange={(e) => setGiftCode(e.target.value)} placeholder="Gift card code" autoComplete="off" />
                  <button className="btn-secondary whitespace-nowrap" disabled={pending || sale.dueMinor === 0}>
                    Pay with gift card
                  </button>
                </form>
              )}
              {sale.customer && (
                <AccountTenders
                  sale={sale}
                  money={money}
                  disabled={pending}
                  onPay={(method, amount) =>
                    run(
                      () => payFromAccount(tenantId, sale.id, crypto.randomUUID(), method, amount),
                      (r) => setSale(r.sale),
                    )
                  }
                />
              )}
              {sale.payments
                .filter((p) => ['gift_card', 'store_credit', 'charge'].includes(p.method) && p.status === 'succeeded')
                .map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-md bg-stone-50 px-3 py-2 text-sm">
                    <span>
                      {p.method === 'gift_card'
                        ? `Gift card ••••${p.giftCard?.last4}: ${money(p.amountMinor)} · ${money(p.giftCard?.balanceMinor ?? 0)} left`
                        : `${PAYMENT_METHOD_LABELS[p.method]}: ${money(p.amountMinor)}`}
                    </span>
                    <button
                      className="text-stone-500 hover:underline"
                      disabled={pending}
                      onClick={() => run(() => cancelPayment(tenantId, sale.id, p.id), setSale)}
                    >
                      Undo
                    </button>
                  </div>
                ))}
            </>
          )}

          {sale.customer && sale.paidMinor === 0 && !pendingCard && (sale.rewards?.programOn || sale.rewardMinor > 0) && (
            <RewardPanel
              sale={sale}
              money={money}
              disabled={pending}
              onRedeem={(rewardId) => run(() => redeemReward(tenantId, sale.id, rewardId), setSale)}
              onRemove={() => run(() => removeReward(tenantId, sale.id), setSale)}
              onEnroll={() => run(() => enrollAtRegister(tenantId, sale.id, sale.customer!.id), setSale)}
            />
          )}

          {sale.payments.every((p) => p.status !== 'succeeded' || ['gift_card', 'store_credit', 'charge'].includes(p.method)) && !pendingCard && (
            <button className="text-sm text-red-700 hover:underline" disabled={pending} onClick={() => run(() => voidSale(tenantId, sale.id), setSale)}>
              Void sale
            </button>
          )}
        </div>
      </div>
    );
  }

  // Cart ------------------------------------------------------------------------
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-3">
        <form onSubmit={search} className="flex gap-2">
          <input
            ref={searchRef}
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Scan a barcode, or search by name or SKU"
            autoFocus
          />
          <button className="btn-secondary" disabled={pending}>
            Find
          </button>
          {canOverride && (
            <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setCustomForm(customForm ? null : { description: '', price: '', quantity: '1' })}>
              Custom item
            </button>
          )}
          {canRefund && (
            <button type="button" className="btn-secondary" aria-expanded={showReturn} onClick={() => setShowReturn(!showReturn)}>
              Return
            </button>
          )}
          {held.length > 0 && (
            <button
              type="button"
              className="btn-secondary whitespace-nowrap"
              aria-expanded={showHeld}
              onClick={() => {
                setShowHeld(!showHeld);
                refreshHeld();
              }}
            >
              Held sales ({held.length})
            </button>
          )}
        </form>
        {customForm && (
          <form onSubmit={addCustom} className="card grid gap-2 sm:grid-cols-[1fr_8rem_5rem_auto]" aria-label="Custom item">
            <input
              className="input"
              value={customForm.description}
              onChange={(e) => setCustomForm({ ...customForm, description: e.target.value })}
              maxLength={120}
              placeholder="What is it? e.g. Alterations"
              aria-label="Custom item description"
              autoFocus
            />
            <input
              className="input"
              inputMode="decimal"
              value={customForm.price}
              onChange={(e) => setCustomForm({ ...customForm, price: e.target.value })}
              placeholder="Price"
              aria-label="Custom item price"
            />
            <input
              className="input"
              inputMode="numeric"
              value={customForm.quantity}
              onChange={(e) => setCustomForm({ ...customForm, quantity: e.target.value })}
              aria-label="Custom item quantity"
            />
            <div className="flex items-center gap-2">
              <button className="btn">Add</button>
              <button type="button" className="text-sm text-stone-500 hover:underline" onClick={() => setCustomForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {error && <p className="text-sm text-red-700">{error}</p>}
        {notice && <p className="text-sm text-teal-700">{notice}</p>}
        {showReturn && <ReturnPanel tenantId={tenantId} money={money} scan={returnScan} onClose={() => setShowReturn(false)} />}
        {showHeld && (
          <HeldSalesPanel
            held={held}
            cartEmpty={!cart.length && !cards.length && accountPay === null}
            disabled={pending}
            onResume={resume}
            onDiscard={discard}
            onClose={() => setShowHeld(false)}
          />
        )}
        {hits.length > 0 && (
          <ul className="card divide-y divide-stone-100 p-0">
            {hits.map((h) => (
              <li key={h.variantId}>
                <button className="flex w-full justify-between px-4 py-2 text-left text-sm hover:bg-stone-50" onClick={() => add(h)}>
                  <span>
                    {h.label} {h.sku && <span className="text-stone-400">· {h.sku}</span>}
                  </span>
                  <span>{money(h.priceMinor)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <QuickKeysPanel tenantId={tenantId} money={money} onAdd={add} canEdit={canEditButtons} />
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="pb-2">Item</th>
                <th className="pb-2">Qty</th>
                {canDiscount && <th className="pb-2">Discount</th>}
                <th className="pb-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {priced.map((l) => (
                <tr key={l.key} className="border-t border-stone-100">
                  <td className="py-2">
                    {l.label}
                    {priceEdit?.key === l.key ? (
                      <form
                        className="mt-1 flex items-center gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          savePrice(l);
                        }}
                      >
                        <input
                          className="input w-24 py-1 text-sm"
                          inputMode="decimal"
                          value={priceEdit.value}
                          onChange={(e) => setPriceEdit({ key: l.key, value: e.target.value })}
                          aria-label={`New price for ${l.label}`}
                          autoFocus
                        />
                        <button className="btn-secondary px-2 py-1 text-sm">Set</button>
                        <button type="button" className="text-xs text-stone-500 hover:underline" onClick={() => setPriceEdit(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="text-xs text-stone-500">
                        {l.override !== undefined ? (
                          <>
                            {money(l.unit)} each <span className="text-amber-800">price changed</span>{' '}
                            <span className="line-through">{money(l.priceMinor)}</span>
                          </>
                        ) : l.onLevel ? (
                          <>
                            {money(l.unit)} each <span className="text-brand">{pricing?.levelName}</span>{' '}
                            <span className="line-through">{money(l.priceMinor)}</span>
                          </>
                        ) : (
                          `${money(l.unit)} each${l.custom ? ' · custom item' : ''}`
                        )}
                        {canOverride && (
                          <>
                            {' · '}
                            <button className="hover:underline" onClick={() => setPriceEdit({ key: l.key, value: (l.unit / 100).toFixed(2) })}>
                              Change price
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="flex items-center gap-1">
                      <button className="btn-secondary px-2 py-1" onClick={() => update(l.key, { quantity: l.quantity - 1 })} aria-label="Remove one">
                        −
                      </button>
                      <span className="w-8 text-center tabular-nums">{l.quantity}</span>
                      <button className="btn-secondary px-2 py-1" onClick={() => update(l.key, { quantity: l.quantity + 1 })} aria-label="Add one">
                        +
                      </button>
                    </div>
                  </td>
                  {canDiscount && (
                    <td>
                      <input
                        className="input w-24"
                        inputMode="decimal"
                        placeholder="0.00"
                        defaultValue={l.discountMinor ? (l.discountMinor / 100).toFixed(2) : ''}
                        onBlur={(e) => {
                          const v = e.target.value.trim() ? parseMoney(e.target.value) : 0;
                          if (v === null || v > l.gross) {
                            setError(`Discount on ${l.label} must be between 0 and ${money(l.gross)}`);
                            return;
                          }
                          setError('');
                          update(l.key, { discountMinor: v });
                        }}
                      />
                    </td>
                  )}
                  <td className="text-right tabular-nums">{money(l.gross - l.discountMinor - l.customerDiscount)}</td>
                </tr>
              ))}
              {cards.map((c) => (
                <tr key={c.key} className="border-t border-stone-100">
                  <td className="py-2">
                    Gift card{c.code.trim() ? ` ${c.code.trim()}` : ''}
                    <div className="text-xs text-stone-500">{c.code.trim() ? 'Printed card, or reload' : 'New code, printed on the receipt'} · no tax</div>
                  </td>
                  <td>
                    <button className="text-xs text-stone-500 hover:underline" onClick={() => setCards((cs) => cs.filter((x) => x.key !== c.key))}>
                      Remove
                    </button>
                  </td>
                  {canDiscount && <td />}
                  <td className="text-right tabular-nums">{money(c.amountMinor)}</td>
                </tr>
              ))}
              {accountPay !== null && (
                <tr className="border-t border-stone-100">
                  <td className="py-2">
                    Payment on account
                    <div className="text-xs text-stone-500">Comes off what {customer?.name} owes · no tax</div>
                  </td>
                  <td>
                    <button className="text-xs text-stone-500 hover:underline" onClick={() => setAccountPay(null)}>
                      Remove
                    </button>
                  </td>
                  {canDiscount && <td />}
                  <td className="text-right tabular-nums">{money(accountPay)}</td>
                </tr>
              )}
              {cart.length === 0 && cards.length === 0 && accountPay === null && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-stone-500">
                    Scan or search to add items.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {giftCards &&
          (cardForm ? (
            <form
              className="card flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const amount = parseMoney(cardForm.amount);
                if (!amount || amount < 100) return setError('Enter the gift card amount, $1.00 or more');
                setError('');
                setCards((cs) => [...cs, { key: crypto.randomUUID(), code: cardForm.code, amountMinor: amount }]);
                setCardForm(null);
              }}
            >
              <label className="text-sm">
                Amount
                <input
                  className="input mt-1 w-28"
                  inputMode="decimal"
                  placeholder="25.00"
                  value={cardForm.amount}
                  onChange={(e) => setCardForm({ ...cardForm, amount: e.target.value })}
                  autoFocus
                />
              </label>
              <label className="flex-1 text-sm">
                Card code <span className="text-stone-400">(printed card or reload; blank for a new code)</span>
                <input className="input mt-1" value={cardForm.code} onChange={(e) => setCardForm({ ...cardForm, code: e.target.value })} autoComplete="off" />
              </label>
              <button className="btn-secondary">Add gift card</button>
              <button type="button" className="text-sm text-stone-500 hover:underline" onClick={() => setCardForm(null)}>
                Cancel
              </button>
            </form>
          ) : (
            <button className="text-sm text-stone-600 hover:underline" onClick={() => setCardForm({ amount: '', code: '' })}>
              + Sell a gift card
            </button>
          ))}
      </div>

      <div className="card h-fit space-y-2">
        {customers && (
          <div className="border-b border-stone-100 pb-3">
            <CustomerPicker tenantId={tenantId} value={customer} onChange={setCustomer} disabled={pending} />
            {pricing && (pricing.levelName || pricing.discountBps) && (
              <p className="mt-2 text-xs font-medium text-brand">
                {[pricing.levelName && `${pricing.levelName} prices`, pricing.discountBps && `${formatPercent(pricing.discountBps)} off`]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {owed && (owed.storeCreditMinor > 0 || owed.chargeMinor !== 0 || owed.chargeLimitMinor !== null) && (
              <div className="mt-2 space-y-1 text-xs text-stone-600">
                {owed.storeCreditMinor > 0 && <p>Store credit: {money(owed.storeCreditMinor)}</p>}
                {(owed.chargeMinor !== 0 || owed.chargeLimitMinor !== null) && (
                  <p>
                    Owes {money(owed.chargeMinor)} on account
                    {owed.chargeLimitMinor !== null && ` (limit ${money(owed.chargeLimitMinor)})`}
                  </p>
                )}
                {owed.chargeMinor > 0 && accountPay === null && (
                  <form
                    className="flex gap-2 pt-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const amount = parseMoney(accountPayInput || (owed.chargeMinor / 100).toFixed(2));
                      if (!amount || amount > owed.chargeMinor) return setError(`A payment on account can be up to the ${money(owed.chargeMinor)} owed`);
                      setError('');
                      setAccountPay(amount);
                    }}
                  >
                    <input
                      className="input w-28 py-1 text-sm"
                      inputMode="decimal"
                      placeholder={(owed.chargeMinor / 100).toFixed(2)}
                      value={accountPayInput}
                      onChange={(e) => setAccountPayInput(e.target.value)}
                      aria-label="Payment on account"
                    />
                    <button className="btn-secondary py-1 text-sm">Take payment on account</button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
        <Row label="Subtotal" value={money(estimate.subtotal)} />
        {estimate.discount > 0 && <Row label="Discounts" value={`−${money(estimate.discount)}`} />}
        {estimate.customerDiscount > 0 && (
          <Row label={`Customer discount ${formatPercent(pricing?.discountBps ?? 0)}`} value={`−${money(estimate.customerDiscount)}`} />
        )}
        {estimate.cards > 0 && <Row label="Gift cards" value={money(estimate.cards)} />}
        {accountPay !== null && <Row label="Payment on account" value={money(accountPay)} />}
        <Row label="Tax" value={money(estimate.tax)} />
        <Row label="Total" value={money(estimate.total)} strong />
        <button className="btn mt-2 w-full py-3 text-base" disabled={(!cart.length && !cards.length && accountPay === null) || pending} onClick={charge}>
          Charge {money(estimate.total)}
        </button>
        {cart.length + cards.length > 0 &&
          (holdLabel === null ? (
            <div className="flex justify-center gap-6 text-sm text-stone-500">
              <button className="hover:underline" disabled={pending} onClick={() => setHoldLabel('')}>
                Hold sale
              </button>
              <button className="hover:underline" onClick={clearCart}>
                Clear cart
              </button>
            </div>
          ) : (
            <form onSubmit={hold} className="space-y-2 border-t border-stone-100 pt-3">
              <input
                className="input"
                value={holdLabel}
                onChange={(e) => setHoldLabel(e.target.value)}
                maxLength={60}
                placeholder="Name or note, e.g. Blue jacket (optional)"
                aria-label="Name for the held sale"
                autoFocus
              />
              <div className="flex gap-2">
                <button className="btn-secondary flex-1" disabled={pending}>
                  Hold sale
                </button>
                <button type="button" className="text-sm text-stone-500 hover:underline" onClick={() => setHoldLabel(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ))}
      </div>
    </div>
  );
}

/** Store credit and the charge account, when the sale's customer has them. */
function AccountTenders({
  sale,
  money,
  disabled,
  onPay,
}: {
  sale: Sale;
  money: (n: number) => string;
  disabled: boolean;
  onPay: (method: 'store_credit' | 'charge', amountMinor: number) => void;
}) {
  const c = sale.customer!;
  const credit = Math.min(sale.dueMinor, c.accounts.storeCreditMinor);
  // No charging a payment on account to the account it pays.
  const paysAccount = sale.lines.some((l) => l.kind === 'account_payment');
  const room = c.chargeLimitMinor === null || paysAccount ? null : Math.max(0, c.chargeLimitMinor - c.accounts.chargeMinor);
  const charge = room === null ? 0 : Math.min(sale.dueMinor, room);
  if (sale.dueMinor === 0 || (credit <= 0 && room === null)) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {credit > 0 && (
        <button className="btn-secondary" disabled={disabled} onClick={() => onPay('store_credit', credit)}>
          Use {money(credit)} store credit
          <span className="ml-1 text-xs text-stone-500">of {money(c.accounts.storeCreditMinor)}</span>
        </button>
      )}
      {room !== null && (
        <button
          className="btn-secondary"
          disabled={disabled || charge <= 0}
          onClick={() => onPay('charge', charge)}
          title={`${money(room)} left under their limit`}
        >
          {charge > 0 ? `Charge ${money(charge)} to ${c.name.split(/\s+/)[0]}’s account` : `${c.name.split(/\s+/)[0]} is at their account limit`}
        </button>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'border-t border-stone-200 pt-2 text-lg font-semibold' : 'text-sm'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function SaleTotals({ sale, money }: { sale: Sale; money: (n: number) => string }) {
  return (
    <div className="space-y-1 text-sm">
      {sale.lines.map((l) => (
        <div key={l.id} className="flex justify-between">
          <span>
            {l.quantity} × {l.description}
          </span>
          <span className="tabular-nums">{money(l.unitPriceMinor * l.quantity - (l.discountMinor - l.rewardMinor))}</span>
        </div>
      ))}
      <div className="mt-2 border-t border-stone-200 pt-2">
        <Row label="Subtotal" value={money(sale.subtotalMinor - sale.discountMinor + sale.rewardMinor)} />
        {sale.rewardMinor > 0 && <Row label="Reward" value={`−${money(sale.rewardMinor)}`} />}
        <Row label="Tax" value={money(sale.taxMinor)} />
        <Row label="Total" value={money(sale.totalMinor)} strong />
      </div>
      {sale.payments
        .filter((p) => p.status === 'succeeded')
        .map((p) => (
          <Row
            key={p.id}
            label={
              p.method === 'cash'
                ? `Cash (tendered ${money(p.tenderedMinor ?? p.amountMinor)})`
                : p.method === 'gift_card'
                  ? `Gift card ••••${p.giftCard?.last4 ?? ''}`
                  : PAYMENT_METHOD_LABELS[p.method]
            }
            value={money(p.amountMinor)}
          />
        ))}
    </div>
  );
}

/**
 * The customer's rewards before payment: sign them up if they aren't a member, put one of their
 * rewards on the sale (the whole reward, by a tap), or take it back off.
 */
function RewardPanel({
  sale,
  money,
  disabled,
  onRedeem,
  onRemove,
  onEnroll,
}: {
  sale: Sale;
  money: (n: number) => string;
  disabled: boolean;
  onRedeem: (rewardId: string) => void;
  onRemove: () => void;
  onEnroll: () => void;
}) {
  const r = sale.rewards;
  const name = sale.customer!.name.split(/\s+/)[0];
  if (sale.rewardMinor > 0) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md bg-teal-50 p-3 text-sm">
        <span>
          Reward used: <strong>−{money(sale.rewardMinor)}</strong>
        </span>
        <button className="text-stone-600 hover:underline" disabled={disabled} onClick={onRemove}>
          Take off
        </button>
      </div>
    );
  }
  if (!r?.programOn) return null;
  if (!r.member) {
    if (!r.promptEnroll) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-teal-200 bg-teal-50 p-3 text-sm">
        <span>{name} isn’t in the rewards program. Ask if they’d like to join.</span>
        <button className="btn-secondary" disabled={disabled} onClick={onEnroll}>
          Join rewards
        </button>
      </div>
    );
  }
  const items = sale.lines.filter((l) => l.kind === 'item').reduce((n, l) => n + l.unitPriceMinor * l.quantity - l.discountMinor, 0);
  // What each reward would take off: the whole amount, but no more than the items come to.
  const off = (x: Reward) =>
    x.kind === 'amount' ? Math.min(x.amountMinor ?? 0, items) : Math.floor((items * (x.percentBps ?? 0)) / 10_000);
  const usable = r.openRewards.filter((x) => x.usable);
  const held = r.openRewards.length - usable.length;
  return (
    <div className="space-y-2 rounded-md border border-stone-200 p-3 text-sm">
      <p>
        {name}: {money(Math.max(0, r.progressMinor))} of {money(r.thresholdMinor)} toward the next reward.
        {held > 0 && ` ${held} reward${held === 1 ? '' : 's'} not ready yet.`}
      </p>
      {usable.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {usable.map((x) => (
            <button key={x.id} className="btn-secondary" disabled={disabled || off(x) === 0} onClick={() => onRedeem(x.id)}>
              Use {rewardLabel(x, money)}
              {x.kind === 'percent' && off(x) > 0 ? ` (−${money(off(x))})` : ''}
              {x.expiresAt ? <span className="ml-1 text-xs text-stone-500">until {new Date(x.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
