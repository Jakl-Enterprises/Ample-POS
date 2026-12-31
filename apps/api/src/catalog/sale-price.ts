import { schema } from '@pos/db';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../core/database';

/**
 * Sale prices. A variant's sale price is charged instead of its regular price while it's in effect: from
 * its start day to its end day, both inclusive and either one open-ended, counted in the business's time zone.
 * The server prices every sale with this; the registers use `currentPriceMinor` from the catalog to show it.
 */

export interface SaleFields {
  priceMinor: number;
  salePriceMinor: number | null;
  saleStartsOn: string | null;
  saleEndsOn: string | null;
}

/**
 * Today's date (YYYY-MM-DD) where the business is: at `locationId` (a sale's store), or else at its first open
 * location. Row-level security keeps the lookup to the current business.
 */
export async function storeToday(db: Db, locationId?: string): Promise<string> {
  const l = schema.locations;
  const [location] = await db.tx
    .select({ timezone: l.timezone })
    .from(l)
    .where(locationId ? eq(l.id, locationId) : isNull(l.archivedAt))
    .orderBy(asc(l.createdAt), asc(l.id))
    .limit(1);
  return dayIn(location?.timezone ?? 'UTC', new Date());
}

/** The calendar day of `at` in a time zone, as YYYY-MM-DD. An unknown zone falls back to UTC. */
export function dayIn(timeZone: string, at: Date): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format('UTC');
  }
}

/** Whether the variant's sale price applies on `today`. */
export function onSale(v: Omit<SaleFields, 'priceMinor'>, today: string): boolean {
  return (
    v.salePriceMinor != null &&
    (v.saleStartsOn == null || v.saleStartsOn <= today) &&
    (v.saleEndsOn == null || v.saleEndsOn >= today)
  );
}

/** What the variant costs on `today`: the sale price while in effect, otherwise the regular price. */
export function currentPrice(v: SaleFields, today: string): number {
  return onSale(v, today) ? v.salePriceMinor! : v.priceMinor;
}

/** The same in SQL, for lists: `product_variants` must be in the query under its own name. */
export function currentPriceSql(today: string) {
  const v = schema.productVariants;
  return sql<number>`case when ${v.salePriceMinor} is not null
      and (${v.saleStartsOn} is null or ${v.saleStartsOn} <= ${today}::date)
      and (${v.saleEndsOn} is null or ${v.saleEndsOn} >= ${today}::date)
    then ${v.salePriceMinor} else ${v.priceMinor} end`.mapWith(Number);
}
