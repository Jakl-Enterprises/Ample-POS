import { describe, expect, it } from 'vitest';
import {
  ApiClient,
  Cart,
  CatalogIndex,
  Checkout,
  formatMoney,
  parseMoney,
  priceCart,
  quickCashAmounts,
  returnableLines,
  returnAmount,
  rewardLabel,
  rewardPreview,
  registerButtons,
  downloadRegisterButtons,
  type CardReader,
  type CatalogVariant,
  type CollectResult,
} from './index';

const variant = (id: string, priceMinor: number, name = 'Default'): CatalogVariant => ({
  id,
  productId: `p-${id}`,
  productName: `Item ${id}`,
  name,
  sku: null,
  priceMinor,
  trackInventory: true,
  barcodes: [],
});

describe('Cart', () => {
  it('adds, merges repeat scans, changes quantities and totals before tax', () => {
    let cart = Cart.empty()
      .add(variant('a', 350))
      .add(variant('b', 1200, 'Large'))
      .add(variant('a', 350));
    expect(cart.lines.map((l) => [l.label, l.quantity])).toEqual([
      ['Item a', 2],
      ['Item b — Large', 1],
    ]);
    expect(cart.subtotalMinor).toBe(1900);
    cart = cart.setQuantity('b', 3).setQuantity('a', 0);
    expect(cart.lines).toEqual([{ variantId: 'b', label: 'Item b — Large', unitMinor: 1200, quantity: 3 }]);
    expect(cart.itemCount).toBe(3);
  });
});

describe('register helpers', () => {
  it('parses and formats money in cents', () => {
    expect(parseMoney('12')).toBe(1200);
    expect(parseMoney('$1,012.5')).toBe(101250);
    expect(parseMoney('1.234')).toBeNull();
    expect(formatMoney(101250)).toBe('$1,012.50');
  });

  it('searches the catalog by every word', () => {
    const index = new CatalogIndex([variant('mug', 1200, 'Blue'), variant('tee', 2000, 'Large')]);
    expect(index.search('item blu').map((v) => v.id)).toEqual(['mug']);
    expect(index.search('item').map((v) => v.id)).toEqual(['mug', 'tee']);
    expect(index.search('  ')).toEqual([]);
  });
});

describe('quickCashAmounts', () => {
  it('offers exact change and the next round amounts', () => {
    expect(quickCashAmounts(1337)).toEqual([1337, 1400, 1500, 2000]);
    expect(quickCashAmounts(2000)).toEqual([2000, 5000, 10_000]);
  });
});

/** A server holding one sale, with card payments that the test settles. */
function fakeServer() {
  const sale = {
    id: 'sale-1',
    status: 'open' as 'open' | 'completed',
    receiptNumber: null as number | null,
    currency: 'USD',
    subtotalMinor: 1000,
    discountMinor: 0,
    taxMinor: 100,
    totalMinor: 1100,
    paidMinor: 0,
    pendingMinor: 0,
    dueMinor: 1100,
    lines: [],
    payments: [] as {
      id: string;
      method: 'card' | 'cash';
      status: 'pending' | 'succeeded' | 'canceled';
      amountMinor: number;
      tenderedMinor: number | null;
      changeMinor: number | null;
      lastError: string | null;
    }[],
  };
  const state = {
    processorOutcome: 'pending' as 'pending' | 'succeeded' | 'declined',
    declineMessage: null as string | null,
    dropSyncs: 0,
    calls: [] as string[],
    /** Helcim: the store has several readers and none was chosen. */
    readers: null as { id: string; name: string; code: string }[] | null,
    /** Helcim: syncs before the reader's answer arrives. */
    syncsUntilAnswer: 0,
  };
  const complete = () => {
    sale.paidMinor = sale.payments.filter((p) => p.status === 'succeeded').reduce((t, p) => t + p.amountMinor, 0);
    sale.pendingMinor = sale.payments.filter((p) => p.status === 'pending').reduce((t, p) => t + p.amountMinor, 0);
    sale.dueMinor = Math.max(0, sale.totalMinor - sale.paidMinor - sale.pendingMinor);
    if (sale.paidMinor >= sale.totalMinor) Object.assign(sale, { status: 'completed', receiptNumber: 42 });
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const impl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    state.calls.push(`${init?.method} ${path}`);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/sales/sale-1' && init?.method !== 'POST') return json(sale);
    if (path === '/sales/sale-1/payments') {
      if (state.readers && body.method === 'card' && !body.readerId)
        return json({ code: 'choose_card_reader', message: 'Choose the card reader', readers: state.readers }, 409);
      let p = sale.payments.find((x) => x.id === body.id);
      if (!p) {
        p =
          body.method === 'cash'
            ? {
                id: body.id,
                method: 'cash',
                status: 'succeeded',
                amountMinor: Math.min(body.tenderedMinor, sale.dueMinor),
                tenderedMinor: body.tenderedMinor,
                changeMinor: Math.max(0, body.tenderedMinor - sale.dueMinor),
                lastError: null,
              }
            : { id: body.id, method: 'card', status: 'pending', amountMinor: sale.dueMinor, tenderedMinor: null, changeMinor: null, lastError: null };
        sale.payments.push(p);
        complete();
      }
      return json({ payment: p, clientSecret: p.method === 'card' && p.status === 'pending' ? `${p.id}_secret` : null, sale });
    }
    const m = /^\/sales\/sale-1\/payments\/([^/]+)\/(sync|cancel)$/.exec(path);
    if (m) {
      if (m[2] === 'sync' && state.dropSyncs > 0) {
        state.dropSyncs--;
        throw new TypeError('Network request failed');
      }
      const p = sale.payments.find((x) => x.id === m[1])!;
      if (m[2] === 'sync' && state.syncsUntilAnswer > 0) {
        state.syncsUntilAnswer--;
        return json(sale);
      }
      if (p.status === 'pending' && state.processorOutcome === 'declined') {
        p.status = 'canceled';
        p.lastError = 'The card was declined';
      } else if (p.status === 'pending') {
        if (state.processorOutcome === 'succeeded') p.status = 'succeeded';
        else if (m[2] === 'cancel') p.status = 'canceled';
        p.lastError = state.declineMessage;
      }
      complete();
      if (m[2] === 'cancel' && p.status === 'succeeded') return json({ message: 'The card payment had already gone through', sale }, 409);
      return json(sale);
    }
    return json({ message: `unhandled ${path}` }, 404);
  }) as unknown as typeof fetch;
  let n = 0;
  return { sale, state, checkout: new Checkout(new ApiClient({ baseUrl: 'http://pos.test', fetch: impl }), () => `pay-${++n}`) };
}

function reader(...results: CollectResult[]): CardReader & { secrets: string[] } {
  const secrets: string[] = [];
  return {
    secrets,
    async collect(secret) {
      secrets.push(secret);
      return results.shift()!;
    },
    async cancelCollect() {},
  };
}

describe('Checkout card payments', () => {
  it('marks the sale paid only once the server confirms it with the processor', async () => {
    const server = fakeServer();
    const r = reader({ status: 'approved' });
    server.state.processorOutcome = 'succeeded';
    const outcome = await server.checkout.payCard('sale-1', r);
    expect(outcome).toMatchObject({ status: 'paid', sale: { status: 'completed', receiptNumber: 42 } });
    expect(r.secrets).toEqual(['pay-1_secret']);
    expect(server.state.calls).toEqual(['POST /sales/sale-1/payments', 'POST /sales/sale-1/payments/pay-1/sync']);
  });

  it('does not trust a reader that says approved when the processor disagrees', async () => {
    const server = fakeServer();
    const outcome = await server.checkout.payCard('sale-1', reader({ status: 'approved' }));
    expect(outcome).toMatchObject({ status: 'retry', paymentId: 'pay-1' });
  });

  it('keeps a declined payment open so the same payment can be retried', async () => {
    const server = fakeServer();
    server.state.declineMessage = 'Your card was declined.';
    const r = reader({ status: 'declined', message: 'Declined by reader' }, { status: 'approved' });
    const first = await server.checkout.payCard('sale-1', r);
    expect(first).toEqual(expect.objectContaining({ status: 'retry', paymentId: 'pay-1', message: 'Your card was declined.' }));

    server.state.processorOutcome = 'succeeded';
    server.state.declineMessage = null;
    const second = await server.checkout.payCard('sale-1', r, 'pay-1');
    expect(second.status).toBe('paid');
    expect(r.secrets).toEqual(['pay-1_secret', 'pay-1_secret']);
    expect(server.sale.payments).toHaveLength(1);
  });

  it('cancels the payment when the card is not presented, unless it went through anyway', async () => {
    const server = fakeServer();
    const canceled = await server.checkout.payCard('sale-1', reader({ status: 'canceled', message: 'Canceled' }));
    expect(canceled.status).toBe('canceled');
    expect(server.sale.payments[0]!.status).toBe('canceled');
    expect(server.sale.dueMinor).toBe(1100);

    server.state.processorOutcome = 'succeeded';
    const raced = await server.checkout.payCard('sale-1', reader({ status: 'canceled', message: 'Canceled' }));
    expect(raced.status).toBe('canceled');
    expect(raced.sale.status).toBe('completed');
  });

  it('retries the confirmation when the connection drops right after the tap', async () => {
    const server = fakeServer();
    server.state.processorOutcome = 'succeeded';
    server.state.dropSyncs = 2;
    expect((await server.checkout.payCard('sale-1', reader({ status: 'approved' }))).status).toBe('paid');
  });

  it('waits for a server-driven reader (Helcim) until the customer pays', async () => {
    const server = fakeServer();
    server.state.processorOutcome = 'succeeded';
    server.state.syncsUntilAnswer = 2;
    const outcome = await server.checkout.payOnServerReader('sale-1', 'pay-9', { shouldStop: () => false, intervalMs: 1 });
    expect(outcome).toMatchObject({ status: 'paid', sale: { status: 'completed' } });
    expect(server.state.calls.filter((c) => c.endsWith('/sync'))).toHaveLength(3);
  });

  it('reports a decline on a server-driven reader as a released payment with the reason', async () => {
    const server = fakeServer();
    server.state.processorOutcome = 'declined';
    const outcome = await server.checkout.payOnServerReader('sale-1', 'pay-9', { shouldStop: () => false, intervalMs: 1 });
    expect(outcome).toMatchObject({ status: 'canceled', message: 'The card was declined' });
  });

  it('asks which reader when the store has several, then uses the one picked', async () => {
    const server = fakeServer();
    server.state.readers = [
      { id: 'r1', name: 'Front', code: 'AB12' },
      { id: 'r2', name: 'Back', code: 'CD34' },
    ];
    const ask = await server.checkout.payOnServerReader('sale-1', 'pay-9', { shouldStop: () => false, intervalMs: 1 });
    expect(ask).toMatchObject({ status: 'choose_reader', readers: [{ id: 'r1' }, { id: 'r2' }] });
    expect(server.sale.payments).toHaveLength(0);

    server.state.processorOutcome = 'succeeded';
    expect((await server.checkout.payOnServerReader('sale-1', 'pay-9', { readerId: 'r2', shouldStop: () => false, intervalMs: 1 })).status).toBe('paid');
  });

  it('cancels a server-driven reader payment when the cashier stops waiting', async () => {
    const server = fakeServer();
    server.state.syncsUntilAnswer = 100;
    let polls = 0;
    const outcome = await server.checkout.payOnServerReader('sale-1', 'pay-9', { shouldStop: () => ++polls > 3, intervalMs: 1 });
    expect(outcome.status).toBe('canceled');
    expect(server.sale.payments[0]!.status).toBe('canceled');
    expect(server.state.calls.at(-1)).toBe('POST /sales/sale-1/payments/pay-9/cancel');
  });

  it('records cash and returns the change', async () => {
    const server = fakeServer();
    const res = await server.checkout.payCash('sale-1', 2000);
    expect(res.changeMinor).toBe(900);
    expect(res.sale.status).toBe('completed');
  });
});

describe('Checkout customers', () => {
  it('picks the customer already on file instead of failing on a duplicate', async () => {
    const calls: string[] = [];
    const impl = (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push(`${init?.method} ${path}`);
      if (path === '/customers' && init?.method === 'POST') {
        return new Response(JSON.stringify({ code: 'customer_exists', message: 'Ana already has this email', customer: { id: 'c-1', name: 'Ana' } }), {
          status: 409,
        });
      }
      if (path === '/customers/c-1')
        return new Response(JSON.stringify({ id: 'c-1', name: 'Ana', email: 'ana@example.com', phone: null, visits: 3, sales: [] }));
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    const checkout = new Checkout(new ApiClient({ baseUrl: 'http://pos.test', fetch: impl }), () => 'id');
    const result = await checkout.addCustomer({ name: 'Ana L', email: 'ana@example.com' });
    expect(result).toEqual({ existing: true, customer: { id: 'c-1', name: 'Ana', email: 'ana@example.com', phone: null } });
    expect(calls).toEqual(['POST /customers', 'GET /customers/c-1']);
  });

  it('knows whether this person can use customers', async () => {
    const tenant = (modules: string[], permissions: string[]) =>
      new Checkout(
        new ApiClient({
          baseUrl: 'http://pos.test',
          fetch: (async () => new Response(JSON.stringify({ enabledModules: modules, membership: { permissions } }))) as unknown as typeof fetch,
        }),
        () => 'id',
      );
    expect(await tenant(['pos', 'customers'], ['customers.use']).customersAvailable()).toBe(true);
    expect(await tenant(['pos', 'customers'], ['*']).customersAvailable()).toBe(true);
    expect(await tenant(['pos'], ['*']).customersAvailable()).toBe(false);
    expect(await tenant(['pos', 'customers'], ['pos.sell']).customersAvailable()).toBe(false);
  });
});

describe('rewards', () => {
  const dollars = { kind: 'amount' as const, amountMinor: 500, percentBps: null };
  const percent = { kind: 'percent' as const, amountMinor: null, percentBps: 1000 };
  it('words a reward and previews what it takes off, no more than the items', () => {
    const money = (m: number) => `$${(m / 100).toFixed(2)}`;
    expect(rewardLabel(dollars, money)).toBe('$5.00 off');
    expect(rewardLabel(percent, money)).toBe('10% off');
    expect(rewardPreview(dollars, { subtotalMinor: 1200, discountMinor: 100 })).toBe(500);
    expect(rewardPreview(dollars, { subtotalMinor: 400, discountMinor: 0 })).toBe(400);
    expect(rewardPreview(percent, { subtotalMinor: 1255, discountMinor: 0 })).toBe(125);
  });
  it('carries a payment on account through cart changes', () => {
    const cart = Cart.empty().withAccountPayment(5000);
    expect(cart.isEmpty).toBe(false);
    const more = cart.add(variant('a', 350)).setQuantity('a', 2);
    expect(more.accountPaymentMinor).toBe(5000);
    expect(more.subtotalMinor).toBe(700);
    expect(more.withAccountPayment(null).accountPaymentMinor).toBeNull();
    expect(Cart.empty().withAccountPayment(0).isEmpty).toBe(true);
  });
  it('prices the cart at the customer’s level and discount, rounding like the server', () => {
    const cart = Cart.empty().add(variant('a', 10000)).add(variant('b', 1999)).add(variant('b', 1999));
    const priced = priceCart(cart, { priceLevel: 2, levelName: 'Wholesale', discountBps: 1000, prices: { a: 8000 } });
    expect(priced.lines.map((l) => [l.priceMinor, l.onLevel, l.customerDiscountMinor])).toEqual([
      [8000, true, 800],
      [1999, false, 400], // 10% of 39.98 = 3.998, rounded half up
    ]);
    expect(priced).toMatchObject({ subtotalMinor: 11998, customerDiscountMinor: 1200 });
    expect(priceCart(cart, null)).toMatchObject({ subtotalMinor: 13998, customerDiscountMinor: 0 });
  });
});

describe('Checkout returns', () => {
  const saleBody = {
    id: 'sale-9',
    status: 'completed',
    receiptNumber: 1042,
    lines: [
      { id: 'l-1', description: 'Wool socks', quantity: 3, unitPriceMinor: 1200, totalMinor: 3888, refundedQuantity: 1 },
      { id: 'l-2', description: 'Hemming', quantity: 1, unitPriceMinor: 1500, totalMinor: 1620, refundedQuantity: 1 },
    ],
  };
  const server = (handler: (path: string, method: string, body: Record<string, unknown>) => [unknown, number?]) => {
    const calls: string[] = [];
    const impl = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push(`${init?.method} ${u.pathname}${u.search}`);
      const [body, status = 200] = handler(u.pathname, init?.method ?? 'GET', init?.body ? JSON.parse(String(init.body)) : {});
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    let n = 0;
    return { calls, checkout: new Checkout(new ApiClient({ baseUrl: 'http://pos.test', fetch: impl }), () => `id-${++n}`) };
  };

  it('lists only what can still come back, at its price with tax', () => {
    expect(returnableLines(saleBody).map((l) => [l.id, l.remaining, l.eachMinor])).toEqual([['l-1', 2, 1296]]);
  });

  it('works out the refund as the server does, with the last item taking what is left', () => {
    // $10.00 for 3: one is $3.33, and the last two of what's left are $6.67.
    const [line] = returnableLines({ lines: [{ id: 'l', description: 'Pens', quantity: 3, unitPriceMinor: 333, totalMinor: 1000, refundedQuantity: 1, refundedMinor: 333 }] });
    expect(returnAmount(line!, 1)).toBe(333);
    expect(returnAmount(line!, 2)).toBe(667);
    expect(returnAmount(line!, 0)).toBe(0);
  });

  it('finds a sale by its receipt number, or says there is none', async () => {
    const { checkout, calls } = server((path) => (path === '/sales' ? [{ sales: calls.length > 1 ? [] : [{ id: 'sale-9' }] }] : [saleBody]));
    expect((await checkout.findReceipt(1042))?.id).toBe('sale-9');
    expect(await checkout.findReceipt(7)).toBeNull();
    expect(calls).toEqual(['GET /sales?receipt=1042&limit=1', 'GET /sales/sale-9', 'GET /sales?receipt=7&limit=1']);
  });

  it('records a refund against this register, and reports when Interac debit must go back on the reader first', async () => {
    let onReader = true;
    const sent: unknown[] = [];
    const { checkout } = server((path, method, body) => {
      if (path === '/sales/sale-9/refunds') {
        sent.push(body);
        if (onReader) return [{ code: 'refund_on_reader', message: 'Refund it on the reader first', paymentId: 'p-1', amountMinor: 1296 }, 409];
        return [{}];
      }
      return [saleBody];
    });
    const request = { id: 'r-1', lines: [{ saleLineId: 'l-1', quantity: 1 }], restock: true };
    expect(await checkout.refund('sale-9', request, 'reg-1')).toEqual({ status: 'on_reader', paymentId: 'p-1', amountMinor: 1296, message: 'Refund it on the reader first' });
    onReader = false;
    expect((await checkout.refund('sale-9', request, 'reg-1')).status).toBe('refunded');
    // The same refund id both times, so a retry never refunds twice.
    expect(sent).toEqual([
      { ...request, registerSessionId: 'reg-1' },
      { ...request, registerSessionId: 'reg-1' },
    ]);
  });

  it('passes on other refund errors, such as no permission', async () => {
    const { checkout } = server(() => [{ message: 'You do not have permission to do that' }, 403]);
    await expect(checkout.refund('sale-9', { id: 'r-1', lines: [], restock: false })).rejects.toThrow('permission');
  });

  it('asks which reader for an Interac debit refund when the store has several', async () => {
    const readers = [{ id: 'rd-1', name: 'Front', code: 'A1' }];
    const { checkout } = server((_path, _m, body) =>
      body.readerId
        ? [{ id: body.id, paymentId: 'p-1', amountMinor: 1296, readerCode: 'A1', status: 'pending', error: null, recorded: false }]
        : [{ code: 'choose_card_reader', message: 'Choose the card reader', readers }, 409],
    );
    expect(await checkout.startReaderRefund('sale-9', { paymentId: 'p-1', amountMinor: 1296 })).toEqual({ status: 'choose_reader', readers });
    const started = await checkout.startReaderRefund('sale-9', { paymentId: 'p-1', amountMinor: 1296, readerId: 'rd-1' });
    expect(started.status === 'started' && started.refund.readerCode).toBe('A1');
  });

  it('knows whether this person may refund', async () => {
    const as = (permissions: string[]) => server(() => [{ membership: { permissions } }]).checkout.canRefund();
    expect(await as(['pos.sell', 'pos.refund'])).toBe(true);
    expect(await as(['*'])).toBe(true);
    expect(await as(['pos.sell'])).toBe(false);
  });
});

describe('register buttons', () => {
  it('keeps the business’s order and each product’s option order, priced from the local catalog', async () => {
    const api = new ApiClient({
      baseUrl: 'http://pos.test',
      fetch: (async () =>
        new Response(
          JSON.stringify({
            items: [
              { id: 'p-tee', name: 'Tee', variants: [{ id: 'tee-l' }, { id: 'tee-s' }] },
              { id: 'p-gone', name: 'Gone', variants: [{ id: 'gone' }] },
              { id: 'p-mug', name: 'Mug', variants: [{ id: 'mug' }] },
            ],
            more: false,
          }),
        )) as unknown as typeof fetch,
    });
    const refs = await downloadRegisterButtons(api);
    expect(refs[0]).toEqual({ productId: 'p-tee', variantIds: ['tee-l', 'tee-s'] });
    const catalog = new CatalogIndex([
      { ...variant('tee-s', 1800, 'Small'), productId: 'p-tee', productName: 'Tee' },
      { ...variant('mug', 1200), productId: 'p-mug', productName: 'Mug' },
      { ...variant('tee-l', 2000, 'Large'), productId: 'p-tee', productName: 'Tee' },
    ]);
    const buttons = registerButtons(refs, catalog);
    // "Gone" isn't in the local catalog, so it has no button.
    expect(buttons.map((b) => [b.name, b.variants.map((v) => `${v.name} ${v.priceMinor}`)])).toEqual([
      ['Tee', ['Large 2000', 'Small 1800']],
      ['Mug', ['Default 1200']],
    ]);
  });
});

describe('Checkout held sales', () => {
  const fake = (handler: (method: string, path: string, body: Record<string, unknown>) => [unknown, number?]) => {
    const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
    const impl = (async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? 'GET', path: new URL(url).pathname, body: init?.body ? JSON.parse(String(init.body)) : {} };
      calls.push(call);
      const [body, status = 200] = handler(call.method, call.path, call.body);
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { calls, checkout: new Checkout(new ApiClient({ baseUrl: 'http://pos.test', fetch: impl }), () => 'id') };
  };

  it('holds the cart with its customer and a trimmed label', async () => {
    const { calls, checkout } = fake(() => [{ id: 'h-1' }, 201]);
    const cart = Cart.empty().add(variant('tee', 2000), 2).add(variant('mug', 1200)).withAccountPayment(500);
    await checkout.holdSale(cart, 'c-1', '  Blue jacket  ');
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/registers/held',
      body: {
        label: 'Blue jacket',
        customerId: 'c-1',
        lines: [{ variantId: 'tee', quantity: 2 }, { variantId: 'mug', quantity: 1 }, { accountPayment: { amountMinor: 500 } }],
      },
    });
    await checkout.holdSale(Cart.empty().add(variant('mug', 1200)), null, '   ');
    expect(calls[1]!.body).toEqual({ customerId: null, lines: [{ variantId: 'mug', quantity: 1 }] });
  });

  it('resumes into a cart at today’s prices, with the customer', async () => {
    const { calls, checkout } = fake(() => [
      {
        label: 'Blue jacket',
        customer: { id: 'c-1', name: 'Ana', email: null, phone: null },
        items: [{ key: 'tee', variantId: 'tee', label: 'Tee — Large', sku: null, priceMinor: 2100, quantity: 2, discountMinor: 0 }],
        giftCards: [],
        accountPaymentMinor: 500,
        dropped: 1,
      },
      201,
    ]);
    const r = await checkout.resumeHeldSale('h-1');
    expect(calls[0]!.path).toBe('/registers/held/h-1/resume');
    expect(r.cart.lines).toEqual([{ variantId: 'tee', label: 'Tee — Large', unitMinor: 2100, quantity: 2 }]);
    expect(r.cart.accountPaymentMinor).toBe(500);
    expect(r.cart.subtotalMinor).toBe(4200);
    expect([r.customer?.name, r.label, r.dropped]).toEqual(['Ana', 'Blue jacket', 1]);
  });

  it('discards, and reports a sale another register already took', async () => {
    const { calls, checkout } = fake((method) => (method === 'DELETE' ? [null, 204] : [{ message: 'That held sale is gone. Another register may have resumed it.' }, 404]));
    await checkout.discardHeldSale('h-1');
    expect(calls[0]).toMatchObject({ method: 'DELETE', path: '/registers/held/h-1' });
    await expect(checkout.resumeHeldSale('h-2')).rejects.toThrow('Another register may have resumed it');
  });
});
