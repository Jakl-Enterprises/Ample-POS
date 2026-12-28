import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from '@nestjs/common';
import { schema } from '@pos/db';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { Db } from '../../core/database';
import { Public, RequireModule, RequirePermission } from '../../core/decorators';
import { Events } from '../../core/events';
import { RateLimiter } from '../../core/rate-limit';
import { runAsSystem } from '../../core/system-context';
import { ZodPipe } from '../../core/zod';
import { normaliseStoreAddress, WooSyncService } from './woo-sync.service';

const connectBody = z.object({
  storeAddress: z
    .string()
    .max(300)
    .transform((v, ctx) => {
      const address = normaliseStoreAddress(v);
      if (!address) ctx.addIssue({ code: 'custom', message: 'use the store’s https address, e.g. https://shop.example.com' });
      return address ?? '';
    }),
  consumerKey: z.string().trim().regex(/^ck_[A-Za-z0-9]{20,64}$/, 'a WooCommerce consumer key starts with ck_'),
  consumerSecret: z.string().trim().regex(/^cs_[A-Za-z0-9]{20,64}$/, 'a WooCommerce consumer secret starts with cs_'),
});
const settingsBody = z.object({ locationId: z.string().uuid().nullable() });

@Controller('integrations/woocommerce')
@RequireModule('ecommerce-sync')
@RequirePermission('sync.manage')
export class WooController {
  constructor(private readonly sync: WooSyncService) {}

  @Get()
  status() {
    return this.sync.status();
  }

  @Post('connect')
  connect(@Body(new ZodPipe(connectBody)) body: z.infer<typeof connectBody>) {
    return this.sync.connect(body);
  }

  @Delete()
  disconnect() {
    return this.sync.disconnect();
  }

  @Put('settings')
  settings(@Body(new ZodPipe(settingsBody)) body: z.infer<typeof settingsBody>) {
    return this.sync.updateSettings(body);
  }

  @Post('import')
  importCatalog() {
    return this.sync.importCatalog();
  }

  @Post('push')
  push() {
    return this.sync.pushInventory();
  }

  @Post('reconcile')
  reconcile() {
    return this.sync.reconcile();
  }

  @Post('webhooks')
  registerWebhooks() {
    return this.sync.registerWebhooks();
  }

  @Get('issues')
  issues() {
    return this.sync.issues();
  }

  @Post('issues/:id/resolve')
  resolve(@Param('id', ParseIntPipe) id: number) {
    return this.sync.resolveIssue(id);
  }
}

/** Deliveries per connection per minute, and bad signatures per address per 10 minutes. */
const DELIVERY_LIMIT = 600;
const BAD_SIGNATURE_LIMIT = 20;
const TOO_MANY = 'Too many webhook requests. Try again in a few minutes.';

/** WooCommerce's test delivery when a webhook is created: unsigned, form-encoded, carries nothing to act on. */
const PING = /^webhook_id=\d{1,12}$/;

/**
 * WooCommerce webhooks. The URL names the connection; the body is verified
 * with that connection's secret, de-duplicated by delivery id, and queued for
 * the worker, which re-reads the product or order from the store instead of
 * trusting the body.
 */
@Controller('webhooks/woocommerce')
export class WooWebhookController {
  private readonly logger = new Logger('WooWebhook');

  constructor(
    private readonly db: Db,
    private readonly sync: WooSyncService,
    private readonly events: Events,
    private readonly limiter: RateLimiter,
  ) {}

  @Public()
  @Post(':connectionId')
  @HttpCode(200)
  async receive(@Param('connectionId', ParseUUIDPipe) connectionId: string, @Req() req: RawBodyRequest<Request>) {
    const [row] = await this.db.pool.execute<{ tenant_id: string | null }>(sql`select app_connection_tenant(${connectionId}::uuid) as tenant_id`);
    if (!row?.tenant_id) throw new NotFoundException();
    this.limiter.check(`woo-webhook:${connectionId}`, DELIVERY_LIMIT, TOO_MANY);
    this.limiter.check(`woo-webhook-bad:${req.ip}`, BAD_SIGNATURE_LIMIT, TOO_MANY);
    this.limiter.hit(`woo-webhook:${connectionId}`, 60_000);
    const raw = req.rawBody ?? Buffer.alloc(0);
    const header = (name: string) => {
      const v = req.headers[name];
      return typeof v === 'string' ? v : undefined;
    };
    const signature = header('x-wc-webhook-signature');
    // Acknowledge the creation ping so WooCommerce accepts the address; nothing is done with it.
    if (!signature && PING.test(raw.toString('utf8').trim())) return { received: true, ping: true };

    return runAsSystem(this.db, row.tenant_id, async () => {
      const conn = await this.sync.connection();
      if (!conn || conn.id !== connectionId) throw new NotFoundException();
      const expected = createHmac('sha256', this.sync.credentials(conn).webhookSecret).update(raw).digest();
      const given = Buffer.from(signature ?? '', 'base64');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        this.limiter.hit(`woo-webhook-bad:${req.ip}`, 10 * 60_000);
        this.logger.warn(`Rejected a webhook with a bad signature for connection ${conn.id}`);
        throw new UnauthorizedException('Invalid webhook signature');
      }

      const deliveryId = header('x-wc-webhook-delivery-id');
      if (deliveryId) {
        const inserted = await this.db.tx
          .insert(schema.processedWebhooks)
          .values({ tenantId: conn.tenantId, connectionId: conn.id, webhookId: `wc:${deliveryId.slice(0, 64)}` })
          .onConflictDoNothing()
          .returning({ id: schema.processedWebhooks.webhookId });
        if (!inserted.length) return { received: true, duplicate: true };
      }

      let body: { id?: unknown; parent_id?: unknown } = {};
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        this.logger.warn(`Unparseable webhook body for ${conn.id}`);
      }
      const id = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : null);
      const topic = (header('x-wc-webhook-topic') ?? 'unknown').slice(0, 64);
      // A variation's change arrives as a product update; work on its product.
      const resourceId = topic.startsWith('product.') ? (id(body.parent_id) ?? id(body.id)) : id(body.id);
      await this.events.emit('woocommerce.webhook', { connectionId: conn.id, topic, resourceId });
      return { received: true };
    });
  }
}
