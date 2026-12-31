import { currentPriceSql, storeToday } from '../catalog/sale-price';
import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { schema } from '@pos/db';
import { hasPermission } from '@pos/modules';
import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { Db } from '../core/database';
import { RequireModule, RequirePermission } from '../core/decorators';
import { Events } from '../core/events';
import { currentTenant, currentUserId } from '../core/request-context';
import { ZodPipe } from '../core/zod';
import { saleLine } from './sales.controller';
import { SalesService } from './sales.service';

/** Most carts one location can have parked at once. */
export const HELD_SALES_LIMIT = 50;

const holdBody = z.object({
  label: z.string().trim().max(60).optional(),
  customerId: z.string().uuid().nullable().optional(),
  lines: z.array(saleLine).min(1).max(200),
});

type Line = z.infer<typeof saleLine>;

/**
 * What in a held sale only the web register can ring up, or null if the tablet
 * register can resume it whole. The tablet sells catalog items at their price,
 * plus payments on account; it has no custom items, gift cards, typed prices or
 * line discounts, so it must not take such a sale off hold and lose those lines.
 */
export function webOnlyReason(lines: Line[]): string | null {
  if (lines.some((l) => 'custom' in l)) return 'a custom item';
  if (lines.some((l) => 'giftCard' in l)) return 'a gift card';
  if (lines.some((l) => 'variantId' in l && l.unitPriceMinor !== undefined)) return 'a changed price';
  if (lines.some((l) => ('variantId' in l && l.discountMinor > 0))) return 'a discount';
  return null;
}

/**
 * Parking a cart at the register to serve the next customer, and bringing it back.
 * Held sales belong to a location: any register open there sees and can resume them.
 * Resuming deletes the held sale in the same statement that reads it, so two
 * registers can't both take the same cart.
 */
@Controller('registers/held')
@RequireModule('pos')
export class HeldSalesController {
  constructor(
    private readonly db: Db,
    private readonly sales: SalesService,
    private readonly events: Events,
  ) {}

  @RequirePermission('pos.sell')
  @Get()
  async list() {
    const register = await this.sales.currentRegister();
    if (!register) return [];
    const h = schema.heldSales;
    const rows = await this.db.tx
      .select({
        id: h.id,
        label: h.label,
        itemCount: h.itemCount,
        createdAt: h.createdAt,
        customerName: schema.customers.name,
        heldBy: schema.users.displayName,
        heldByEmail: schema.users.email,
        lines: h.lines,
      })
      .from(h)
      .leftJoin(schema.customers, eq(schema.customers.id, h.customerId))
      .leftJoin(schema.users, eq(schema.users.id, h.heldBy))
      .where(eq(h.locationId, register.locationId))
      .orderBy(asc(h.createdAt), asc(h.id));
    return rows.map(({ heldByEmail, lines, ...r }) => ({ ...r, heldBy: r.heldBy ?? heldByEmail, webOnly: webOnlyReason(lines as Line[]) }));
  }

  @RequirePermission('pos.sell')
  @Post()
  async hold(@Body(new ZodPipe(holdBody)) body: z.infer<typeof holdBody>) {
    const register = await this.requireRegister();
    if (body.customerId) await this.sales.checkCustomer(body.customerId);
    if (!body.customerId && body.lines.some((l) => 'accountPayment' in l)) {
      throw new ConflictException('A payment on account needs the customer on the sale');
    }
    const h = schema.heldSales;
    const [{ n } = { n: 0 }] = await this.db.tx.select({ n: count() }).from(h).where(eq(h.locationId, register.locationId));
    if (n >= HELD_SALES_LIMIT) throw new ConflictException(`This location already has ${HELD_SALES_LIMIT} held sales. Resume or discard some first.`);

    const itemCount = body.lines.reduce((sum, l) => sum + ('variantId' in l ? l.quantity : 'custom' in l ? l.custom.quantity : 1), 0);
    const [row] = await this.db.tx
      .insert(h)
      .values({
        tenantId: currentTenant().tenantId,
        locationId: register.locationId,
        label: body.label || null,
        customerId: body.customerId ?? null,
        lines: body.lines,
        itemCount,
        heldBy: currentUserId(),
      })
      .returning({ id: h.id, label: h.label, itemCount: h.itemCount, createdAt: h.createdAt });
    await this.events.audit('sale.held', { type: 'held_sale', id: row!.id }, { locationId: register.locationId, itemCount });
    return row;
  }

  /** Takes the held sale off the list and returns its cart, priced and labelled from today's catalog. */
  @RequirePermission('pos.sell')
  @Post(':id/resume')
  async resume(@Param('id', ParseUUIDPipe) id: string) {
    const held = await this.take(id);
    const stored = held.lines as Line[];

    const customer = held.customerId ? await this.findCustomer(held.customerId) : null;
    const canDiscount = hasPermission(currentTenant().permissions, 'pos.discount');
    // Typed prices and custom items come back only for a cashier who may use them; others get catalog prices.
    const canOverride = hasPermission(currentTenant().permissions, 'pos.price_override');
    const variantIds = stored.flatMap((l) => ('variantId' in l ? [l.variantId] : []));
    const v = schema.productVariants;
    const p = schema.products;
    const sellable = variantIds.length
      ? await this.db.tx
          .select({
            id: v.id,
            name: v.name,
            sku: v.sku,
            // Today's price: the sale price while one is in effect.
            priceMinor: currentPriceSql(await storeToday(this.db, held.locationId)),
            product: p.name,
          })
          .from(v)
          .innerJoin(p, eq(p.id, v.productId))
          .where(and(inArray(v.id, variantIds), eq(v.status, 'active'), eq(p.status, 'active')))
      : [];
    const byId = new Map(sellable.map((s) => [s.id, s]));

    let dropped = 0;
    const items = [];
    const giftCards = [];
    let accountPaymentMinor: number | null = null;
    for (const line of stored) {
      if ('variantId' in line) {
        const s = byId.get(line.variantId);
        if (!s) {
          dropped++;
          continue;
        }
        const override = canOverride && line.unitPriceMinor !== undefined && line.unitPriceMinor !== s.priceMinor ? line.unitPriceMinor : undefined;
        items.push({
          key: s.id,
          variantId: s.id,
          label: s.name === 'Default' ? s.product : `${s.product} — ${s.name}`,
          sku: s.sku,
          priceMinor: s.priceMinor,
          quantity: line.quantity,
          discountMinor: canDiscount ? line.discountMinor : 0,
          ...(override !== undefined ? { override } : {}),
        });
      } else if ('custom' in line) {
        if (!canOverride) {
          dropped++;
          continue;
        }
        items.push({
          key: `custom:${randomUUID()}`,
          variantId: '',
          label: line.custom.description,
          sku: null,
          priceMinor: line.custom.unitPriceMinor,
          quantity: line.custom.quantity,
          discountMinor: canDiscount ? line.custom.discountMinor : 0,
          custom: true,
        });
      } else if ('giftCard' in line) {
        giftCards.push(line.giftCard);
      } else if (customer) {
        accountPaymentMinor = line.accountPayment.amountMinor;
      } else {
        dropped++;
      }
    }
    await this.events.audit('sale.resumed', { type: 'held_sale', id }, { heldBy: held.heldBy, dropped });
    return { label: held.label, customer, items, giftCards, accountPaymentMinor, dropped };
  }

  @RequirePermission('pos.sell')
  @Delete(':id')
  @HttpCode(204)
  async discard(@Param('id', ParseUUIDPipe) id: string) {
    const held = await this.take(id);
    await this.events.audit('sale.held_discarded', { type: 'held_sale', id }, { heldBy: held.heldBy, itemCount: held.itemCount });
  }

  private async requireRegister() {
    const register = await this.sales.currentRegister();
    if (!register) throw new ConflictException('Open a register first');
    return register;
  }

  /** Deletes and returns a held sale at this register's location, or 404 if it's gone (another register took it). */
  private async take(id: string) {
    const register = await this.requireRegister();
    const h = schema.heldSales;
    const [held] = await this.db.tx
      .delete(h)
      .where(and(eq(h.id, id), eq(h.locationId, register.locationId)))
      .returning();
    if (!held) throw new NotFoundException('That held sale is gone. Another register may have resumed it.');
    return held;
  }

  /** The customer, if they still exist and this cashier may use customers; otherwise the sale resumes without one. */
  private async findCustomer(customerId: string) {
    try {
      await this.sales.checkCustomer(customerId);
    } catch {
      return null;
    }
    const c = schema.customers;
    const [row] = await this.db.tx.select({ id: c.id, name: c.name, email: c.email, phone: c.phone }).from(c).where(eq(c.id, customerId));
    return row ?? null;
  }
}
