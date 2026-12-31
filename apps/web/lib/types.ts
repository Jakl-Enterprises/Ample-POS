export interface Me {
  user: { id: string; email: string | null; displayName: string | null };
  /** emailVerified is true for accounts whose email needs no confirming. */
  account: { hasPassword: boolean; emailVerified: boolean; twoFactor: { enabled: boolean; setupPending: boolean; recoveryCodesLeft: number } };
  tenants: { id: string; name: string; slug: string; role: { key: string; name: string } }[];
}

export interface CurrentTenant {
  tenant: { id: string; name: string; slug: string; currency: string; receiptSettings: { footer?: string; phone?: string; website?: string; layout?: unknown[] } };
  membership: { id: string; role: { id: string; key: string }; permissions: string[] };
  enabledModules: string[];
  /** When the business logo last changed; null without one. */
  logoUpdatedAt: string | null;
  /** When the separate receipt logo last changed; null when receipts use the business logo. */
  receiptLogoUpdatedAt: string | null;
  billing: TenantBilling | null;
  /** Set when Ample POS staff are viewing this business read-only. */
  support?: { expiresAt: string; reason: string } | null;
}

export type BillingStanding = 'free' | 'trial' | 'active' | 'past_due' | 'lapsed';

export interface TenantBilling {
  standing: BillingStanding;
  trialEndsAt: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
}

export interface BillingSummary {
  standing: BillingStanding;
  trialEndsAt: string;
  /** Made free by Ample POS: nothing to pay. */
  free: { since: string } | null;
  provider: 'simulated' | 'stripe';
  canManageOnline: boolean;
  subscription: { status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; syncedAt: string | null } | null;
  lines: { moduleId: string; name: string; unitMinor: number; quantity: number; totalMinor: number }[];
  included: string[];
  monthlyTotalMinor: number;
  currency: string;
  plan: { id: PlanId; name: string; registersPerLocation: number };
  plans: PlanInfo[];
  website: { id: 'sync' | 'simple' | 'complex'; name: string; setupMinor: number; setupCharged: boolean; setupOwedMinor: number } | null;
  websiteAddons: { id: 'sync' | 'simple' | 'complex'; name: string; description: string; setupMinor: number }[];
}

export type PlanId = 'starter' | 'growth' | 'pro';

export interface PlanInfo {
  id: PlanId;
  name: string;
  tagline: string;
  baseMinor: number;
  extraLocationMinor: number;
  registersPerLocation: number;
  websiteMaintenanceMinor: number;
}

export interface NavSection {
  title: string;
  /** Each item names the tool it belongs to, if any; a group can hold pages of several tools. */
  /** alsoActive: other pages that light this entry up, e.g. a tab of the same page. */
  items: { label: string; path: string; moduleId?: string; alsoActive?: string[] }[];
}

export interface ModuleSummary {
  id: string;
  name: string;
  description: string;
  phase: number;
  monthlyPriceMinor: number;
  dependsOn: string[];
  permissions: { key: string; description: string }[];
  enabled: boolean;
  missingDependencies: string[];
  /** False while Ample POS has the tool switched off for everyone. */
  available: boolean;
  /** Ample POS switched it off for this business. */
  blocked: boolean;
  /** Ample POS made it free for this business. */
  comped: boolean;
}

export interface Location {
  id: string;
  name: string;
  kind: 'store' | 'warehouse' | 'office';
  timezone: string;
  taxRateBps: number;
  address: LocationAddress | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface LocationAddress {
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
}

export interface Device {
  id: string;
  locationId: string;
  name: string;
  kind: string;
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  createdAt: string;
}

export interface Printer {
  id: string;
  locationId: string;
  name: string;
  kind: 'receipt' | 'tag';
  connection: 'usb' | 'network_share' | 'ip';
  address: string | null;
  port: number | null;
  language: 'escpos' | 'star' | 'zpl' | 'epl' | 'tspl' | 'system';
  paper: string | null;
  registerId: string | null;
}

export interface Scanner {
  id: string;
  locationId: string;
  name: string;
  brand: string | null;
  model: string | null;
  connection: 'usb' | 'bluetooth' | 'serial';
  deviceId: string | null;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  permissions: string[];
  isSystem: boolean;
}

export interface Member {
  id: string;
  status: 'active' | 'suspended';
  user: { id: string; email: string | null; displayName: string | null };
  role: { id: string; key: string; name: string };
  /** Added by hand: signs in by picking their name and typing a PIN. */
  signsInWithPin: boolean;
  pinLocked: boolean;
}

export interface AuditEntry {
  id: number;
  action: string;
  targetType: string | null;
  targetId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
  actor: { email: string | null; displayName: string | null } | null;
}

export const can = (permissions: string[], key: string) => permissions.includes('*') || permissions.includes(key);

export interface Variant {
  id: string;
  productId: string;
  name: string;
  sku: string | null;
  /** The regular price. */
  priceMinor: number;
  costMinor: number | null;
  /** Charged instead of the price from `saleStartsOn` to `saleEndsOn` (store days, inclusive; either open-ended). */
  salePriceMinor: number | null;
  saleStartsOn: string | null;
  saleEndsOn: string | null;
  /** What the register charges today, and whether that's the sale price. */
  currentPriceMinor: number;
  onSale: boolean;
  /** The retail ("compare at") price; never charged. */
  retailMinor: number | null;
  weightLb: number | null;
  lengthIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  trackInventory: boolean;
  status: 'active' | 'archived';
  version: number;
  barcodes: string[];
}

export interface Product {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  category2: string | null;
  /** New, Open box, Used… */
  condition: string | null;
  status: 'active' | 'archived';
  /** Shown on the register's Favourites tab. */
  quickKey: boolean;
  version: number;
  variants: Variant[];
}

/** A row of the Items table (GET /catalog/items). Codes and cost are null for an item with several variants. */
export interface ItemRow {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  status: 'active' | 'archived';
  version: number;
  imageId: string | null;
  /** The main photo's link when it's a linked photo. */
  imageUrl: string | null;
  variantCount: number;
  sku: string | null;
  barcode: string | null;
  costMinor: number | null;
  priceMinor: number | null;
  priceMaxMinor: number | null;
  /** Null without access to stock, or when no variant is tracked. */
  quantity: number | null;
}

export interface ItemsSummary {
  totalItems: number;
  totalQuantity: number | null;
  inventoryValueMinor: number | null;
}

export interface ProductImage {
  id: string;
  position: number;
  /** Null for a linked photo (its size isn't known). */
  width: number | null;
  height: number | null;
  /** Where browsers load the photo from: a linked photo's host, or R2 for one kept there; null when it's served by Ample. */
  url: string | null;
  /** The small copy's address (R2), or the same as url. */
  thumbUrl: string | null;
  /** Uploaded in Ample, rather than a link a connected app sent. */
  uploaded: boolean;
}

export interface StockLevel {
  variantId: string;
  variantName: string;
  sku: string | null;
  productId: string;
  productName: string;
  onHand: number;
  reorderPoint: number | null;
  reorderQuantity: number | null;
  /** At or below its reorder point. */
  low: boolean;
}

export interface Movement {
  id: number;
  locationName: string;
  variantName: string;
  productName: string;
  quantityDelta: number;
  reason: string;
  note: string | null;
  occurredAt: string;
  actor: { email: string | null; displayName: string | null } | null;
}

export interface CountSummary {
  id: string;
  name: string;
  status: 'open' | 'submitted' | 'approved' | 'cancelled';
  locationId: string;
  locationName: string;
  startedAt: string;
  entryCount: number;
}

export interface CountLine {
  variantId: string;
  productName: string;
  variantName: string;
  sku: string | null;
  counted: number;
  countedAt: string;
  expected: number;
  discrepancy: number;
  onHandNow: number;
}

export interface CountDetail {
  id: string;
  name: string;
  status: CountSummary['status'];
  locationId: string;
  startedAt: string;
  lines: CountLine[];
  totals: { items: number; withDiscrepancy: number; netUnits: number };
}

export interface CountEntry {
  id: string;
  variantName: string;
  productName: string;
  quantity: number;
  countedAt: string;
  voidedAt: string | null;
  countedBy: { email: string | null; displayName: string | null } | null;
}

export const variantLabel = (productName: string, variantName: string) => (variantName === 'Default' ? productName : `${productName} — ${variantName}`);

export interface RegisterSummary {
  id: string;
  locationId: string;
  locationName: string;
  deviceId: string | null;
  status: 'open' | 'closed';
  openingFloatMinor: number;
  openedAt: string;
  closedAt: string | null;
  countedCashMinor: number | null;
  totals: {
    salesCount: number;
    grossMinor: number;
    cashMinor: number;
    cardMinor: number;
    giftCardMinor: number;
    storeCreditMinor: number;
    chargeMinor: number;
    cashRefundsMinor: number;
    expectedCashMinor: number | null;
  };
  varianceMinor: number | null;
}

export interface SaleLine {
  id: string;
  /** gift_card: selling or reloading a gift card. account_payment: paying on the customer's charge account. Neither has a product or tax. */
  kind: 'item' | 'gift_card' | 'account_payment';
  variantId: string | null;
  giftCardCode: string | null;
  description: string;
  sku: string | null;
  quantity: number;
  unitPriceMinor: number;
  /** Includes this line's share of a loyalty reward and the customer's discount. */
  discountMinor: number;
  rewardMinor: number;
  customerDiscountMinor: number;
  /** The customer's price level used for this line; null for the regular price. */
  priceLevel: number | null;
  /** Set when the cashier changed the price: the catalog price it replaced. */
  originalPriceMinor: number | null;
  taxMinor: number;
  totalMinor: number;
  refundedQuantity: number;
  refundedMinor: number;
}

export type PaymentMethod = 'cash' | 'card' | 'gift_card' | 'store_credit' | 'charge';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  gift_card: 'Gift card',
  store_credit: 'Store credit',
  charge: 'Charged to account',
};

export interface SalePayment {
  id: string;
  method: PaymentMethod;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled';
  /** Gift card payments: the card's last 4 and what's left on it now. */
  giftCard: { id: string; last4: string; status: 'active' | 'void'; balanceMinor: number } | null;
  amountMinor: number;
  tenderedMinor: number | null;
  changeMinor: number | null;
  provider: string | null;
  lastError: string | null;
}

export interface Sale {
  id: string;
  status: 'open' | 'completed' | 'voided';
  currency: string;
  registerSessionId: string;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxRateBps: number;
  receiptNumber: number | null;
  locationId: string;
  createdAt: string;
  completedAt: string | null;
  lines: SaleLine[];
  payments: SalePayment[];
  refunds: { id: string; amountMinor: number; restock: boolean; reason: string | null; createdAt: string }[];
  paidMinor: number;
  pendingMinor: number;
  dueMinor: number;
  refundedMinor: number;
  customerId: string | null;
  customer: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    /** Null: no charge account. */
    chargeLimitMinor: number | null;
    accounts: { storeCreditMinor: number; chargeMinor: number };
  } | null;
  /** Money off from the reward used on this sale, and which reward. */
  rewardMinor: number;
  rewardId: string | null;
  /** The customer's price level and discount % the sale was priced with. */
  priceLevel: number | null;
  customerDiscountBps: number | null;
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
  /** Can go on a sale now: open, not expired and past the program's hold. */
  usable: boolean;
  redeemedSaleId: string | null;
  redeemedAt: string | null;
  redeemedMinor: number | null;
}

export interface SaleRewards {
  programOn: boolean;
  member: boolean;
  /** Ask the cashier whether the customer wants to join. */
  promptEnroll: boolean;
  /** Tell the cashier when this sale earns a reward. */
  notifyEarned: boolean;
  progressMinor: number;
  thresholdMinor: number;
  rewardKind: 'amount' | 'percent';
  rewardAmountMinor: number;
  rewardPercentBps: number;
  openRewards: Reward[];
  earned: Reward[];
}

export interface RewardSettings {
  enabled: boolean;
  thresholdMinor: number;
  rewardKind: 'amount' | 'percent';
  rewardAmountMinor: number;
  rewardPercentBps: number;
  /** Null: rewards never expire. */
  expiryDays: number | null;
  trackingStartsOn: string;
  /** Null: no end date. */
  trackingEndsOn: string | null;
  overflow: 'carry' | 'one_carry' | 'reset';
  autoEnroll: boolean;
  promptEnroll: boolean;
  notifyEarned: boolean;
  holdDays: number;
}

export interface CustomerRewards {
  programOn: boolean;
  member: { enrolledAt: string; progressMinor: number } | null;
  thresholdMinor: number;
  rewards: Reward[];
}

/** A reward's value in words: "$5.00 off" or "10% off". */
export function rewardLabel(r: Pick<Reward, 'kind' | 'amountMinor' | 'percentBps'>, money: (minor: number) => string): string {
  return r.kind === 'amount' ? `${money(r.amountMinor ?? 0)} off` : `${(r.percentBps ?? 0) / 100}% off`;
}

export interface SaleSummary {
  id: string;
  status: Sale['status'];
  receiptNumber: number | null;
  totalMinor: number;
  currency: string;
  createdAt: string;
  locationId: string;
  locationName: string;
  cashier: string | null;
  cashierEmail: string | null;
  refundedMinor: number;
  customerId: string | null;
  customerName: string | null;
}

export interface CustomerSummary {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
  visits: number;
  spentMinor: number;
  lastVisitAt: string | null;
}

export interface Customer extends CustomerSummary {
  note: string | null;
  sales: (Omit<SaleSummary, 'cashier' | 'cashierEmail' | 'customerId' | 'customerName'> & { completedAt: string | null })[];
  /** Purchases imported from the previous system, one row per receipt. */
  importedHistory: { receipt: string | null; soldOn: string; items: number; totalMinor: number; description: string }[];
  priceLevel: number | null;
  discountBps: number | null;
  chargeLimitMinor: number | null;
  /** Store credit (owed to them) and charge account (owed by them). */
  accounts: { storeCreditMinor: number; chargeMinor: number };
  accountEntries: {
    id: string;
    account: 'store_credit' | 'charge';
    kind: 'adjust' | 'sale' | 'refund' | 'payment';
    amountMinor: number;
    /** Entries made at the register link to their sale. */
    saleId: string | null;
    receiptNumber: number | null;
    note: string | null;
    createdAt: string;
    by: string | null;
  }[];
}

export interface PriceLevelName {
  level: number;
  name: string;
}

export interface GiftCardSummary {
  id: string;
  code: string;
  last4: string;
  status: 'active' | 'void';
  createdAt: string;
  balanceMinor: number;
  lastUsedAt: string | null;
}

export interface GiftCard {
  id: string;
  code: string;
  last4: string;
  status: 'active' | 'void';
  createdAt: string;
  balanceMinor: number;
  entries: {
    id: string;
    kind: 'load' | 'redeem' | 'refund' | 'adjust' | 'void';
    amountMinor: number;
    note: string | null;
    saleId: string | null;
    receiptNumber: number | null;
    createdAt: string;
  }[];
}

export interface Supplier {
  id: string;
  name: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  archivedAt: string | null;
  openOrders: number;
}

export type PurchaseOrderStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'canceled';

export interface PurchaseOrderSummary {
  id: string;
  reference: string;
  number: number;
  status: PurchaseOrderStatus;
  supplierId: string;
  supplierName: string;
  locationId: string;
  locationName: string;
  expectedOn: string | null;
  orderedAt: string | null;
  createdAt: string;
  totalMinor: number;
  itemCount: number;
}

export interface PurchaseOrder {
  id: string;
  reference: string;
  number: number;
  status: PurchaseOrderStatus;
  supplierId: string;
  locationId: string;
  locationName: string;
  supplier: { id: string; name: string; email: string | null; contactName: string | null; phone: string | null };
  note: string | null;
  expectedOn: string | null;
  orderedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  totalMinor: number;
  lines: {
    id: string;
    variantId: string;
    description: string;
    sku: string | null;
    quantityOrdered: number;
    quantityReceived: number;
    unitCostMinor: number;
    onHand: number;
  }[];
  receipts: { id: string; note: string | null; createdAt: string; receivedBy: string | null; units: number }[];
}

export interface LowStockItem {
  variantId: string;
  description: string;
  sku: string | null;
  costMinor: number | null;
  onHand: number;
}

export interface VariantDetails {
  levels: PriceLevelName[];
  /** Level ("2".."5") to price in minor units; missing levels use the regular price. */
  prices: Partial<Record<'2' | '3' | '4' | '5', number>>;
  suppliers: { supplierId: string; name: string; supplierSku: string | null; costMinor: number | null; isPrimary: boolean }[];
  reorderPoints: { locationId: string; locationName: string; reorderPoint: number | null; reorderQuantity: number | null; onHand: number }[];
}

export interface ReorderItem {
  variantId: string;
  description: string;
  sku: string | null;
  supplierId: string | null;
  supplierSku: string | null;
  /** The supplier's cost, or the item's own cost when the supplier has none. */
  unitCostMinor: number;
  onHand: number;
  /** Still to arrive on open orders, drafts included. */
  onOrder: number;
  reorderPoint: number;
  reorderQuantity: number | null;
  suggestedQuantity: number;
}

export interface ReorderGroup {
  supplier: { id: string; name: string } | null;
  items: ReorderItem[];
}

/** One row of the Sales history page: a sale rung up here, or one imported from the old system. */
export interface SalesHistoryRow {
  source: 'ample' | 'imported';
  id: string;
  at: string;
  dateOnly: boolean;
  receipt: string | null;
  locationId: string;
  locationName: string;
  customerId: string | null;
  customerName: string | null;
  cashier: string | null;
  paymentMethods: string[];
  items: number;
  taxMinor: number;
  totalMinor: number;
  refundedMinor: number;
  status: 'completed' | 'voided';
  description: string | null;
}

export interface SalesHistoryPage {
  rows: SalesHistoryRow[];
  nextCursor: string | null;
  summary: { sales: number; totalMinor: number; taxMinor: number; refundedMinor: number } | null;
}

export interface ImportedSale {
  id: string;
  soldOn: string;
  receipt: string | null;
  locationId: string;
  locationName: string;
  customerId: string | null;
  customerName: string | null;
  cashier: string | null;
  paidWith: string | null;
  lines: { sku: string | null; description: string; quantity: number; totalMinor: number; taxMinor: number }[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}
