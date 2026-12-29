import { ApiError, NetworkError, type ApiClient } from './api-client';
import { variantLabel, type CatalogVariant } from './catalog';

// Cart ---------------------------------------------------------------------------

export interface CartLine {
  variantId: string;
  label: string;
  unitMinor: number;
  quantity: number;
}

/**
 * The register's cart. Prices here are for display while ringing up; the
 * server prices the sale (tax, rounding) when it is created.
 */
export class Cart {
  /** `accountPaymentMinor`: a payment on the customer's charge account, rung up like an item. */
  private constructor(
    readonly lines: readonly CartLine[],
    readonly accountPaymentMinor: number | null = null,
  ) {}

  static empty(): Cart {
    return new Cart([]);
  }

  /** A cart brought back from somewhere else, such as a held sale. */
  static restore(lines: CartLine[], accountPaymentMinor: number | null = null): Cart {
    return new Cart(lines, accountPaymentMinor && accountPaymentMinor > 0 ? accountPaymentMinor : null);
  }

  /** Adds (or, with null, removes) a payment on the customer's charge account. */
  withAccountPayment(amountMinor: number | null): Cart {
    return new Cart(this.lines, amountMinor && amountMinor > 0 ? amountMinor : null);
  }

  /** Nothing to charge: no items and no payment on account. */
  get isEmpty(): boolean {
    return !this.lines.length && this.accountPaymentMinor === null;
  }

  /** Scanning the same item again adds one more of it. */
  add(v: CatalogVariant, quantity = 1): Cart {
    const existing = this.lines.find((l) => l.variantId === v.id);
    if (existing) return this.setQuantity(v.id, existing.quantity + quantity);
    return new Cart([...this.lines, { variantId: v.id, label: variantLabel(v), unitMinor: v.priceMinor, quantity }], this.accountPaymentMinor);
  }

  /** Zero or less removes the line. */
  setQuantity(variantId: string, quantity: number): Cart {
    const q = Math.min(10_000, Math.floor(quantity));
    return new Cart(
      q > 0 ? this.lines.map((l) => (l.variantId === variantId ? { ...l, quantity: q } : l)) : this.lines.filter((l) => l.variantId !== variantId),
      this.accountPaymentMinor,
    );
  }

  get itemCount(): number {
    return this.lines.reduce((n, l) => n + l.quantity, 0);
  }

  /** Before tax and discounts. */
  get subtotalMinor(): number {
    return this.lines.reduce((t, l) => t + l.unitMinor * l.quantity, 0);
  }
}

/** A customer's price level and discount for the cart's items (from `/customers/:id/pricing`). */
export interface CustomerPricing {
  priceLevel: number | null;
  levelName: string | null;
  discountBps: number | null;
  /** Variant id to its price at the customer's level; items not listed stay at the regular price. */
  prices: Record<string, number>;
}

export interface PricedCartLine extends CartLine {
  /** What one costs this customer (their level's price, or the regular price). */
  priceMinor: number;
  onLevel: boolean;
  /** Their discount % on this line, rounded half up as the server does. */
  customerDiscountMinor: number;
}

/**
 * The cart at a customer's prices, before tax, for display: the server prices the
 * sale itself when it's created, the same way.
 */
export function priceCart(cart: Cart, pricing: CustomerPricing | null): { lines: PricedCartLine[]; subtotalMinor: number; customerDiscountMinor: number } {
  const lines = cart.lines.map((l) => {
    const level = pricing?.prices[l.variantId];
    const priceMinor = level ?? l.unitMinor;
    const gross = priceMinor * l.quantity;
    const bps = pricing?.discountBps ?? 0;
    const customerDiscountMinor = bps > 0 ? Math.min(gross, Number((BigInt(gross) * BigInt(bps) * 2n + 10_000n) / 20_000n)) : 0;
    return { ...l, priceMinor, onLevel: level !== undefined, customerDiscountMinor };
  });
  return {
    lines,
    subtotalMinor: lines.reduce((t, l) => t + l.priceMinor * l.quantity, 0),
    customerDiscountMinor: lines.reduce((t, l) => t + l.customerDiscountMinor, 0),
  };
}

// Server shapes ------------------------------------------------------------------

export interface RegisterSession {
  id: string;
  locationId: string;
  status: 'open' | 'closed';
  openingFloatMinor: number;
  openedAt: string;
}

export interface RegisterSummary extends RegisterSession {
  locationName: string;
  countedCashMinor: number | null;
  totals: {
    salesCount: number;
    grossMinor: number;
    cashMinor: number;
    cardMinor: number;
    giftCardMinor?: number;
    storeCreditMinor?: number;
    chargeMinor?: number;
    cashRefundsMinor: number;
    expectedCashMinor: number | null;
  };
  /** Counted minus expected, once closed. */
  varianceMinor: number | null;
}

export interface SalePayment {
  id: string;
  method: 'cash' | 'card' | 'gift_card' | 'store_credit' | 'charge';
  status: 'pending' | 'succeeded' | 'canceled' | 'failed';
  amountMinor: number;
  tenderedMinor: number | null;
  changeMinor: number | null;
  lastError: string | null;
  /** Gift card payments: the card's last 4 and what's left on it now. */
  giftCard?: { last4: string; balanceMinor: number } | null;
}

export interface Sale {
  id: string;
  status: 'open' | 'completed' | 'voided';
  receiptNumber: number | null;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  pendingMinor: number;
  dueMinor: number;
  lines: {
    id: string;
    kind?: 'item' | 'gift_card' | 'account_payment';
    description: string;
    quantity: number;
    unitPriceMinor: number;
    totalMinor: number;
    /** How many of the line have been refunded so far, and for how much. */
    refundedQuantity?: number;
    refundedMinor?: number;
  }[];
  payments: SalePayment[];
  customer: SaleCustomer | null;
  /** Money off from the reward used on this sale (part of discountMinor), and which reward it was. */
  rewardMinor: number;
  rewardId: string | null;
  /** The customer's rewards; null without a customer or while Loyalty rewards is off. */
  rewards: SaleRewards | null;
}

/** One of a customer's rewards: an amount or a percentage off a sale. */
export interface Reward {
  id: string;
  kind: 'amount' | 'percent';
  amountMinor: number | null;
  /** 1000 = 10% off. */
  percentBps: number | null;
  source: 'earned' | 'converted' | 'manual';
  note: string | null;
  issuedAt: string;
  availableAt: string;
  expiresAt: string | null;
  status: 'open' | 'redeemed' | 'void' | 'expired';
  /** It can go on a sale now: open, not expired, and past the program's hold. */
  usable: boolean;
}

export interface SaleRewards {
  /** The program is on (Program Settings). Off, there's nothing to show or use. */
  programOn: boolean;
  member: boolean;
  /** Ask the cashier whether the customer wants to join. */
  promptEnroll: boolean;
  /** Tell the cashier when the sale earns a reward. */
  notifyEarned: boolean;
  progressMinor: number;
  thresholdMinor: number;
  /** Open rewards, oldest first; `usable` says which can go on the sale now. */
  openRewards: Reward[];
  /** Rewards this sale earned. */
  earned: Reward[];
}

/** A reward's value in words, e.g. "$5.00 off" or "10% off". */
export function rewardLabel(r: Pick<Reward, 'kind' | 'amountMinor' | 'percentBps'>, money: (minor: number) => string): string {
  return r.kind === 'amount' ? `${money(r.amountMinor ?? 0)} off` : `${(r.percentBps ?? 0) / 100}% off`;
}

/** Roughly what a reward would take off this sale before tax: never more than the items come to. */
export function rewardPreview(r: Pick<Reward, 'kind' | 'amountMinor' | 'percentBps'>, sale: Pick<Sale, 'subtotalMinor' | 'discountMinor'>): number {
  const items = Math.max(0, sale.subtotalMinor - sale.discountMinor);
  return r.kind === 'amount' ? Math.min(r.amountMinor ?? 0, items) : Math.floor((items * (r.percentBps ?? 0)) / 10_000);
}

/** The sale's customer, with what they can pay from: store credit, and room left on a charge account (none without a limit). */
export interface SaleCustomer extends Customer {
  chargeLimitMinor?: number | null;
  accounts?: { storeCreditMinor: number; chargeMinor: number };
}

/** How much of `dueMinor` the customer's store credit can cover. */
export function storeCreditUsable(sale: Pick<Sale, 'customer' | 'dueMinor'>): number {
  return Math.max(0, Math.min(sale.dueMinor, sale.customer?.accounts?.storeCreditMinor ?? 0));
}

/** How much can still be charged to the customer's account, or null when they don't have one. */
export function chargeRoom(sale: Pick<Sale, 'customer' | 'lines'>): number | null {
  const c = sale.customer;
  if (!c || c.chargeLimitMinor == null || !c.accounts) return null;
  // A payment on account can't be charged to the account it pays.
  if (sale.lines.some((l) => l.kind === 'account_payment')) return null;
  return Math.max(0, c.chargeLimitMinor - c.accounts.chargeMinor);
}

/** A line of a past sale that can still come back, and what one of it is worth with tax. */
export interface ReturnableLine {
  id: string;
  description: string;
  remaining: number;
  eachMinor: number;
  quantity: number;
  totalMinor: number;
  refundedMinor: number;
}

/** What can still be returned from a sale: the server checks it again when the refund is recorded. */
export function returnableLines(sale: Pick<Sale, 'lines'>): ReturnableLine[] {
  return sale.lines
    .map((l) => ({
      id: l.id,
      description: l.description,
      remaining: l.quantity - (l.refundedQuantity ?? 0),
      eachMinor: Math.round(l.totalMinor / l.quantity),
      quantity: l.quantity,
      totalMinor: l.totalMinor,
      refundedMinor: l.refundedMinor ?? 0,
    }))
    .filter((l) => l.remaining > 0);
}

/**
 * What returning `quantity` of a line gives back, worked out as the server
 * does: a share of the line's total, and the last of it whatever is left.
 */
export function returnAmount(line: ReturnableLine, quantity: number): number {
  if (quantity <= 0) return 0;
  if (quantity >= line.remaining) return line.totalMinor - line.refundedMinor;
  return Math.floor((line.totalMinor * quantity) / line.quantity);
}

export interface RefundRequest {
  /** Made once per refund and reused on retry, so a retry never refunds twice. */
  id: string;
  lines: { saleLineId: string; quantity: number }[];
  restock: boolean;
  reason?: string;
}

/** Recorded, or Interac debit on a Helcim reader has to go back on the reader first. */
export type RefundOutcome = { status: 'refunded'; sale: Sale } | { status: 'on_reader'; paymentId: string; amountMinor: number; message: string };

export interface ReaderRefund {
  id: string;
  paymentId: string;
  amountMinor: number;
  readerCode: string;
  status: 'pending' | 'succeeded' | 'failed';
  error: string | null;
  recorded: boolean;
}

/** A customer as the register sees them. */
export interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

interface PaymentResponse {
  payment: SalePayment;
  clientSecret: string | null;
  sale: Sale;
}

export interface TerminalConfig {
  provider: string;
  /**
   * sdk: a real reader through the processor's SDK (Stripe Terminal).
   * server: the server puts the amount on the reader (Helcim); the register waits for the result.
   * simulated: approve/decline buttons.
   */
  readers: 'sdk' | 'server' | 'simulated';
  location: { ready: boolean; problem: string | null };
}

// Card readers -------------------------------------------------------------------

export type CollectResult = { status: 'approved' } | { status: 'declined' | 'canceled' | 'error'; message: string };

/**
 * A card reader driven from the register (Stripe Terminal's SDK in the app).
 * `collect` reads the card and authorizes the payment the server created.
 */
export interface CardReader {
  collect(clientSecret: string): Promise<CollectResult>;
  /** Stops waiting for a card, if the reader allows it at this point. */
  cancelCollect(): Promise<void>;
}

export type CardOutcome =
  | { status: 'paid'; sale: Sale }
  /** The card didn't go through; the payment stays open, so try again or pay another way. */
  | { status: 'retry'; sale: Sale; paymentId: string; message: string }
  /** Released: nothing was charged. A new payment is needed (with the reason, e.g. a decline on a Helcim reader). */
  | { status: 'canceled'; sale: Sale; message?: string };

/** A card reader the server can send a payment to (Helcim). */
export interface ReaderChoice {
  id: string;
  name: string;
  code: string;
}

export type ServerReaderOutcome = CardOutcome | { status: 'choose_reader'; sale: Sale; readers: ReaderChoice[] };

export interface ServerReaderOptions {
  /** The reader to use when the store has several and none is paired with this register. */
  readerId?: string;
  /** Checked between polls: true once the cashier pressed Cancel (or left the screen). */
  shouldStop: () => boolean;
  /** How often to ask the server how the reader is doing. */
  intervalMs?: number;
}

// Held sales ----------------------------------------------------------------------

/** A cart parked at this register's location (`GET /registers/held`). */
export interface HeldSale {
  id: string;
  label: string | null;
  itemCount: number;
  createdAt: string;
  customerName: string | null;
  heldBy: string | null;
  /** What only the web register can ring up (e.g. "a custom item"), or null if this register can resume it. */
  webOnly: string | null;
}

export interface ResumedSale {
  cart: Cart;
  customer: Customer | null;
  label: string | null;
  /** Lines the server left out: items archived since, or a payment on account whose customer is gone. */
  dropped: number;
}

interface ResumeResponse {
  label: string | null;
  customer: Customer | null;
  items: { variantId: string; label: string; priceMinor: number; quantity: number; custom?: boolean }[];
  accountPaymentMinor: number | null;
  dropped: number;
}

/**
 * Runs a sale from cart to paid. Every request carries an id made on the
 * register, so a retry after a dropped connection never creates a second sale
 * or charges a card twice.
 */
export class Checkout {
  constructor(
    private readonly api: ApiClient,
    private readonly newId: () => string,
  ) {}

  currentRegister(): Promise<{ session: RegisterSession | null; paymentsProvider: string }> {
    return this.api.get('/registers/sessions/current');
  }

  openRegister(locationId: string, openingFloatMinor: number): Promise<RegisterSession> {
    return this.api.post('/registers/sessions', { locationId, openingFloatMinor });
  }

  registerSummary(sessionId: string): Promise<RegisterSummary> {
    return this.api.get(`/registers/sessions/${sessionId}`);
  }

  closeRegister(sessionId: string, countedCashMinor: number): Promise<RegisterSummary> {
    return this.api.post(`/registers/sessions/${sessionId}/close`, { countedCashMinor });
  }

  terminalConfig(): Promise<TerminalConfig> {
    return this.api.get('/terminal/config');
  }

  /** `saleId` should be made once per cart and reused if the request is retried. */
  createSale(saleId: string, registerSessionId: string, cart: Cart, customerId: string | null = null): Promise<Sale> {
    return this.api.post('/sales', {
      id: saleId,
      registerSessionId,
      lines: [
        ...cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        ...(cart.accountPaymentMinor ? [{ accountPayment: { amountMinor: cart.accountPaymentMinor } }] : []),
      ],
      ...(customerId ? { customerId } : {}),
    });
  }

  // Held sales ---------------------------------------------------------------------

  /** Sales held at this register's location, oldest first. */
  heldSales(): Promise<HeldSale[]> {
    return this.api.get('/registers/held');
  }

  /** Parks the cart (and its customer) so the register can serve someone else. */
  holdSale(cart: Cart, customerId: string | null, label?: string): Promise<{ id: string }> {
    return this.api.post('/registers/held', {
      ...(label?.trim() ? { label: label.trim() } : {}),
      customerId,
      lines: [
        ...cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
        ...(cart.accountPaymentMinor ? [{ accountPayment: { amountMinor: cart.accountPaymentMinor } }] : []),
      ],
    });
  }

  /**
   * Takes a held sale off the list and returns its cart at today's prices. Only
   * call it for a sale whose `webOnly` is null: this register has no custom
   * items, gift cards, typed prices or line discounts.
   */
  async resumeHeldSale(id: string): Promise<ResumedSale> {
    const res = await this.api.post<ResumeResponse>(`/registers/held/${id}/resume`, {});
    const lines = res.items.filter((i) => !i.custom).map((i) => ({ variantId: i.variantId, label: i.label, unitMinor: i.priceMinor, quantity: i.quantity }));
    return { cart: Cart.restore(lines, res.accountPaymentMinor), customer: res.customer, label: res.label, dropped: res.dropped };
  }

  async discardHeldSale(id: string): Promise<void> {
    await this.api.request('DELETE', `/registers/held/${id}`);
  }

  // Customers ----------------------------------------------------------------------

  /** The customer's price level and discount, with their level's prices for these items. */
  customerPricing(customerId: string, variantIds: string[]): Promise<CustomerPricing> {
    return this.api.get(`/customers/${customerId}/pricing?variantIds=${variantIds.join(',')}`);
  }

  /** A customer's store credit and charge account (null limit: no charge account). */
  async customerAccounts(customerId: string): Promise<{ storeCreditMinor: number; chargeMinor: number; chargeLimitMinor: number | null }> {
    const c = await this.api.get<{ accounts: { storeCreditMinor: number; chargeMinor: number }; chargeLimitMinor: number | null }>(`/customers/${customerId}`);
    return { ...c.accounts, chargeLimitMinor: c.chargeLimitMinor };
  }

  /** Puts one of the customer's rewards on an unpaid sale (the oldest usable one without an id). */
  redeemReward(saleId: string, rewardId?: string): Promise<Sale> {
    return this.api.post(`/sales/${saleId}/reward`, rewardId ? { rewardId } : {});
  }

  /** Signs the customer up for the rewards program. */
  async enroll(customerId: string): Promise<void> {
    await this.api.post('/rewards/members', { customerId });
  }

  /** Takes the reward back off (before payment); it's open again. */
  removeReward(saleId: string): Promise<Sale> {
    return this.api.request('DELETE', `/sales/${saleId}/reward`);
  }

  /** Puts a customer on a sale, or takes them off with null. */
  setSaleCustomer(saleId: string, customerId: string | null): Promise<Sale> {
    return this.api.post(`/sales/${saleId}/customer`, { customerId });
  }

  /** Whether this register can look up customers: the tool is on and the signed-in person may use it. */
  async customersAvailable(): Promise<boolean> {
    const t = await this.api.get<{ enabledModules: string[]; membership: { permissions: string[] } }>('/tenant');
    const p = t.membership.permissions;
    return t.enabledModules.includes('customers') && (p.includes('*') || p.includes('customers.use'));
  }

  /** Whether the business has a tool turned on. */
  async toolEnabled(moduleId: string): Promise<boolean> {
    const t = await this.api.get<{ enabledModules: string[] }>('/tenant');
    return t.enabledModules.includes(moduleId);
  }

  async findCustomers(search: string): Promise<Customer[]> {
    const found = await this.api.get<Customer[]>(`/customers?limit=10&search=${encodeURIComponent(search.trim())}`);
    return found.map(({ id, name, email, phone }) => ({ id, name, email, phone }));
  }

  /**
   * Adds a customer. When their email or phone is already on file, returns that
   * customer instead, with `existing` set, rather than failing.
   */
  async addCustomer(input: { name: string; email?: string; phone?: string }): Promise<{ customer: Customer; existing: boolean }> {
    try {
      const c = await this.api.post<Customer>('/customers', input);
      return { customer: { id: c.id, name: c.name, email: c.email, phone: c.phone }, existing: false };
    } catch (err) {
      const existing = err instanceof ApiError && err.status === 409 ? (err.body as { customer?: { id: string } } | undefined)?.customer : undefined;
      if (!existing) throw err;
      const c = await this.api.get<Customer>(`/customers/${existing.id}`);
      return { customer: { id: c.id, name: c.name, email: c.email, phone: c.phone }, existing: true };
    }
  }

  getSale(saleId: string): Promise<Sale> {
    return this.api.get(`/sales/${saleId}`);
  }

  /** Whether the signed-in person may refund sales (`pos.refund`). The server checks it again on every refund. */
  async canRefund(): Promise<boolean> {
    const t = await this.api.get<{ membership: { permissions: string[] } }>('/tenant');
    const p = t.membership.permissions;
    return p.includes('*') || p.includes('pos.refund');
  }

  /** The sale with this receipt number, or null when there's none. */
  async findReceipt(receiptNumber: number): Promise<Sale | null> {
    const found = await this.api.get<{ sales: { id: string }[] }>(`/sales?receipt=${receiptNumber}&limit=1`);
    return found.sales[0] ? this.getSale(found.sales[0].id) : null;
  }

  /**
   * Records a refund. Cash comes out of `registerSessionId`, which must be this
   * person's open register; cards go back to the card.
   */
  async refund(saleId: string, request: RefundRequest, registerSessionId?: string): Promise<RefundOutcome> {
    try {
      await this.api.post(`/sales/${saleId}/refunds`, { ...request, ...(registerSessionId ? { registerSessionId } : {}) });
      return { status: 'refunded', sale: await this.getSale(saleId) };
    } catch (err) {
      const body = err instanceof ApiError && err.status === 409 ? (err.body as { code?: string; paymentId?: string; amountMinor?: number } | undefined) : undefined;
      if (body?.code === 'refund_on_reader' && body.paymentId && body.amountMinor) {
        return { status: 'on_reader', paymentId: body.paymentId, amountMinor: body.amountMinor, message: (err as Error).message };
      }
      throw err;
    }
  }

  /** Puts an Interac debit refund on the card reader. A store with several readers answers with the readers to choose from. */
  async startReaderRefund(
    saleId: string,
    input: { paymentId: string; amountMinor: number; readerId?: string },
  ): Promise<{ status: 'started'; refund: ReaderRefund } | { status: 'choose_reader'; readers: ReaderChoice[] }> {
    try {
      return { status: 'started', refund: await this.api.post<ReaderRefund>(`/sales/${saleId}/reader-refunds`, { id: this.newId(), ...input }) };
    } catch (err) {
      const body = err instanceof ApiError && err.status === 409 ? (err.body as { code?: string; readers?: ReaderChoice[] } | undefined) : undefined;
      if (body?.code === 'choose_card_reader' && body.readers) return { status: 'choose_reader', readers: body.readers };
      throw err;
    }
  }

  /** Asks how a refund on the reader went (`sync`), or stops waiting for the card (`cancel`). */
  readerRefundStep(saleId: string, refundId: string, step: 'sync' | 'cancel'): Promise<ReaderRefund> {
    return this.api.post(`/sales/${saleId}/reader-refunds/${refundId}/${step}`);
  }

  voidSale(saleId: string): Promise<Sale> {
    return this.api.post(`/sales/${saleId}/void`);
  }

  async payCash(saleId: string, tenderedMinor: number, paymentId = this.newId()): Promise<{ sale: Sale; changeMinor: number }> {
    const res = await this.api.post<PaymentResponse>(`/sales/${saleId}/payments`, { id: paymentId, method: 'cash', tenderedMinor });
    return { sale: res.sale, changeMinor: res.payment.changeMinor ?? 0 };
  }

  /**
   * Pays what's due (or as much as the card holds) from a gift card. The money
   * comes off the card at once; `undoGiftCard` puts it back while the sale is open.
   */
  async payGiftCard(saleId: string, code: string, paymentId = this.newId()): Promise<Sale> {
    return (await this.api.post<PaymentResponse>(`/sales/${saleId}/payments`, { id: paymentId, method: 'gift_card', code })).sale;
  }

  /** Pays from the sale's customer's store credit (`store_credit`) or charges it to their account (`charge`); up to what's due when no amount is given. */
  async payFromAccount(saleId: string, method: 'store_credit' | 'charge', amountMinor?: number, paymentId = this.newId()): Promise<Sale> {
    return (await this.api.post<PaymentResponse>(`/sales/${saleId}/payments`, { id: paymentId, method, amountMinor })).sale;
  }

  /** Cancels a gift card, store credit or charge payment on an open sale: the money goes back where it came from. */
  undoGiftCard(saleId: string, paymentId: string): Promise<Sale> {
    return this.api.post(`/sales/${saleId}/payments/${paymentId}/cancel`);
  }

  /** What's left on a gift card. */
  giftCardBalance(code: string): Promise<{ last4: string; status: 'active' | 'void'; balanceMinor: number }> {
    return this.api.get(`/gift-cards/balance?code=${encodeURIComponent(code)}`);
  }

  /** Starts (or, with the same `paymentId`, resumes) a card payment for what's due. */
  startCard(saleId: string, paymentId: string, readerId?: string): Promise<PaymentResponse> {
    return this.api.post(`/sales/${saleId}/payments`, { id: paymentId, method: 'card', ...(readerId ? { readerId } : {}) });
  }

  /**
   * Card payment on a reader the server drives (Helcim): the server puts the
   * amount on the reader, then the register asks how it went until the
   * customer has paid, the card is declined or the cashier cancels.
   */
  async payOnServerReader(saleId: string, paymentId: string, options: ServerReaderOptions): Promise<ServerReaderOutcome> {
    let started: PaymentResponse;
    try {
      started = await this.startCard(saleId, paymentId, options.readerId);
    } catch (err) {
      const body = err instanceof ApiError && err.status === 409 ? (err.body as { code?: string; readers?: ReaderChoice[] } | undefined) : undefined;
      if (body?.code === 'choose_card_reader' && body.readers) return { status: 'choose_reader', sale: await this.getSale(saleId), readers: body.readers };
      throw err;
    }
    if (started.payment.status === 'succeeded') return { status: 'paid', sale: started.sale };
    const interval = options.intervalMs ?? 2000;
    for (;;) {
      if (options.shouldStop()) return { status: 'canceled', sale: await this.cancelCard(saleId, paymentId) };
      await new Promise((r) => setTimeout(r, interval));
      if (options.shouldStop()) return { status: 'canceled', sale: await this.cancelCard(saleId, paymentId) };
      let sale: Sale;
      try {
        sale = await this.api.post<Sale>(`/sales/${saleId}/payments/${paymentId}/sync`);
      } catch (err) {
        // A dropped connection while the customer pays: keep asking.
        if (err instanceof NetworkError) continue;
        throw err;
      }
      const payment = sale.payments.find((p) => p.id === paymentId);
      if (sale.status === 'completed' || payment?.status === 'succeeded') return { status: 'paid', sale };
      if (payment?.status === 'canceled' || payment?.status === 'failed') return { status: 'canceled', sale, message: payment.lastError ?? undefined };
    }
  }

  /**
   * Card payment on a reader. The reader's answer is never taken as final: the
   * server re-reads the payment from the processor before the sale is marked paid.
   */
  async payCard(saleId: string, reader: CardReader, paymentId = this.newId()): Promise<CardOutcome> {
    const started = await this.startCard(saleId, paymentId);
    if (started.payment.status === 'succeeded') return { status: 'paid', sale: started.sale };
    if (!started.clientSecret) return this.settle(saleId, paymentId, 'The payment could not be started on the reader');

    const result = await reader.collect(started.clientSecret);
    if (result.status === 'canceled') {
      // The customer or cashier stopped; release the payment so the sale can be paid another way.
      return { status: 'canceled', sale: await this.cancelCard(saleId, paymentId) };
    }
    return this.settle(saleId, paymentId, result.status === 'approved' ? null : result.message);
  }

  /** Test processor only: stands in for the customer tapping a card. */
  async simulateCard(saleId: string, outcome: 'approve' | 'decline', paymentId = this.newId()): Promise<CardOutcome> {
    const started = await this.startCard(saleId, paymentId);
    if (started.payment.status === 'succeeded') return { status: 'paid', sale: started.sale };
    await this.api.post(`/sales/${saleId}/payments/${paymentId}/simulate`, { outcome });
    return this.settle(saleId, paymentId, outcome === 'decline' ? 'Card declined' : null);
  }

  async cancelCard(saleId: string, paymentId: string): Promise<Sale> {
    try {
      return await this.api.post<Sale>(`/sales/${saleId}/payments/${paymentId}/cancel`);
    } catch (err) {
      // It went through after all (e.g. the customer tapped just as we canceled).
      const sale = (err instanceof ApiError && err.status === 409 ? (err.body as { sale?: Sale } | undefined)?.sale : undefined) ?? null;
      if (sale) return sale;
      throw err;
    }
  }

  /** Asks the server for the payment's real state and turns it into an outcome. */
  private async settle(saleId: string, paymentId: string, readerMessage: string | null): Promise<CardOutcome> {
    const sale = await this.syncWithRetry(saleId, paymentId);
    const payment = sale.payments.find((p) => p.id === paymentId);
    if (sale.status === 'completed' || payment?.status === 'succeeded') return { status: 'paid', sale };
    if (payment?.status === 'canceled' || payment?.status === 'failed') return { status: 'canceled', sale };
    return { status: 'retry', sale, paymentId, message: payment?.lastError ?? readerMessage ?? 'The card was not charged. Try again or use another card.' };
  }

  /** A dropped connection right after a tap shouldn't leave the cashier guessing. */
  private async syncWithRetry(saleId: string, paymentId: string, attempts = 3): Promise<Sale> {
    for (let i = 1; ; i++) {
      try {
        return await this.api.post<Sale>(`/sales/${saleId}/payments/${paymentId}/sync`);
      } catch (err) {
        if (!(err instanceof NetworkError) || i >= attempts) throw err;
        await new Promise((r) => setTimeout(r, 500 * i));
      }
    }
  }
}

/** Notes and coins to suggest for cash: exact, then the next round amounts up. */
export function quickCashAmounts(dueMinor: number): number[] {
  const steps = [100, 500, 1000, 2000, 5000, 10_000];
  const out = new Set<number>([dueMinor]);
  for (const step of steps) {
    const up = Math.ceil(dueMinor / step) * step;
    if (up > dueMinor) out.add(up);
    if (out.size >= 4) break;
  }
  return [...out].sort((a, b) => a - b);
}

/** Parses "12", "12.5" or "$1,012.50" into cents without floating point. Null if invalid. */
export function parseMoney(input: string): number | null {
  const m = /^\s*(\d{1,9})(?:\.(\d{1,2}))?\s*$/.exec(input.replace(/[$,]/g, ''));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function formatMoney(minor: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(minor / 100);
}
