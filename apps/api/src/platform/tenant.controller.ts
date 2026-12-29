import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Patch, Post, Put, Res, StreamableFile } from '@nestjs/common';
import { schema } from '@pos/db';
import { hasPermission, MODULES } from '@pos/modules';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { Db } from '../core/database';
import { RequireModule, RequirePermission } from '../core/decorators';
import { Events } from '../core/events';
import { currentTenant, currentUserId } from '../core/request-context';
import { ZodPipe } from '../core/zod';
import { standing } from '../billing/standing';
import { prepareReceiptLogo } from '../sales/receipt-logo';
import { layoutText, RECEIPT_BLOCK_TYPES, resolveReceiptLayout } from '@pos/receipts';
import { enabledModuleIds } from './modules.controller';

/** The two logos: the business's own, and an optional separate one for receipts. */
const LOGOS = {
  business: { table: schema.tenantLogos, noun: 'logo', event: 'logo' },
  receipt: { table: schema.tenantReceiptLogos, noun: 'receipt logo', event: 'receipt_logo' },
} as const;
type LogoKind = (typeof LOGOS)[keyof typeof LOGOS];

/** Logos are capped at 1 MB; base64 adds a third, so the text may be up to about 1.4 MB. */
export const LOGO_MAX_BYTES = 1024 * 1024;
const logoBody = z.object({ data: z.string().min(1).max(Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 4) });

/** The image type, read from the file's own first bytes (never from its name or a declared type). */
export function sniffLogoType(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const updateTenantBody = z.object({ name: z.string().trim().min(1).max(100) });
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);
const receiptBlock = z.object({
  id: z.string().trim().min(1).max(40),
  type: z.enum(RECEIPT_BLOCK_TYPES),
  hidden: z.boolean().optional(),
  text: z.string().max(300).optional(),
  labels: z.record(z.string().max(20), z.string().max(40)).optional(),
});
/** The receipt layout from the Receipts page; the older phone / website / message fields still work alone. */
const receiptSettingsBody = z.object({
  layout: z.array(receiptBlock).max(40).optional(),
  footer: optionalText(300),
  phone: optionalText(40),
  website: optionalText(200),
});

/**
 * The top menus, grouped by job rather than by tool: selling first, then stock and receiving it, customers,
 * the team, reports, Misc, and Settings last. Each menu's pages are its sub-menu row.
 * A tool's pages appear only while it is turned on, wherever they sit. A tool page not placed here lands in Misc, which is hidden while empty.
 */
const NAV_GROUPS = ['Point of Sale', 'Inventory', 'Receiving', 'Customers', 'Rewards', 'Employees', 'Reports', 'Misc', 'Settings', 'Account'] as const;
/** Not a top menu: these pages sit in the account menu (top right), for whoever may manage them. */
const ACCOUNT_GROUP: NavGroup = 'Account';
type NavGroup = (typeof NAV_GROUPS)[number];

/** Where each tool page goes, by path. */
const TOOL_PAGE_GROUP: Record<string, NavGroup> = {
  '/sales/register': 'Point of Sale',
  '/sales': 'Point of Sale',
  '/sales-history': 'Point of Sale',
  '/receipts': 'Settings',
  // Closing out the day: the register shifts and their cash counts. Pages added here should need
  // pos.register.manage ("Open, close and reconcile registers") like Registers does.
  '/registers': 'Point of Sale',
  '/gift-cards': 'Point of Sale',
  '/catalog': 'Inventory',
  '/catalog/categories': 'Inventory',
  '/catalog/departments': 'Inventory',
  '/inventory': 'Inventory',
  '/inventory/counts': 'Inventory',
  '/purchasing': 'Receiving',
  '/purchasing/suppliers': 'Receiving',
  '/customers': 'Customers',
  '/rewards': 'Rewards',
  '/rewards/members': 'Rewards',
  '/rewards/redemptions': 'Rewards',
  '/rewards/settings': 'Rewards',
  '/payments': 'Account',
  '/reports': 'Reports',
  '/clock': 'Employees',
  '/timecards': 'Employees',
  '/schedule': 'Employees',
  '/sync': 'Settings',
};

/** Pages that are part of every business, not of a tool. */
const BUSINESS_PAGES: { group: NavGroup; label: string; path: string; permission?: string; alsoActive?: string[] }[] = [
  { group: 'Account', label: 'Modules', path: '/tools', permission: 'modules.manage' },
  { group: 'Account', label: 'Subscription', path: '/billing', permission: 'billing.manage' },
  { group: 'Settings', label: 'Devices', path: '/devices', permission: 'devices.manage' },
  { group: 'Settings', label: 'API & webhooks', path: '/developers', permission: 'api.manage' },
  // Everyone may look; only tenant.manage and locations.manage may change things. Locations & taxes is its second tab.
  { group: 'Settings', label: 'Business details', path: '/business', alsoActive: ['/locations'] },
  { group: 'Employees', label: 'Profiles', path: '/team', permission: 'members.read' },
  { group: 'Employees', label: 'Roles', path: '/roles', permission: 'roles.manage' },
  { group: 'Settings', label: 'Import & export', path: '/import', permission: 'data.manage' },
  { group: 'Settings', label: 'Audit log', path: '/audit', permission: 'audit.read' },
];

/** Page order within a group, where it matters; pages not listed keep their order after these. */
const GROUP_ORDER: Partial<Record<NavGroup, string[]>> = {
  // Ringing up a sale first; closing out the day after the sales.
  'Point of Sale': ['/sales/register', '/sales', '/sales-history', '/registers', '/gift-cards'],
  // The people and what they may do first, then their hours.
  Employees: ['/team', '/roles', '/clock', '/timecards', '/schedule'],
  // The items and how they are grouped first, then stock on hand and counting it.
  Inventory: ['/catalog', '/catalog/categories', '/catalog/departments', '/inventory', '/inventory/counts'],
  Rewards: ['/rewards', '/rewards/members', '/rewards/redemptions', '/rewards/settings'],
  // The business's own setup first, then tool settings, then billing and data, then the record of who did what.
  Settings: ['/business', '/devices', '/receipts', '/sync', '/import', '/developers', '/audit'],
  Account: ['/tools', '/payments', '/billing'],
};

/** The dashboard, which every member has: '/' in quick links. */
const HOME = '/';
/** Quick links for someone who hasn't chosen their own: the dashboard, making a sale, and products. */
const DEFAULT_QUICK_LINKS = [HOME, '/sales/register', '/catalog'];

const visitBody = z.object({ path: z.string().trim().min(1).max(300).regex(/^\/[\w\-/.]*$/, 'Not a page path') });
const quickLinksBody = z.object({
  paths: z
    .array(z.string().max(100))
    .max(30, 'Choose at most 30 links')
    .refine((paths) => new Set(paths).size === paths.length, 'Each link can be chosen once'),
});

@Controller()
export class TenantController {
  constructor(
    private readonly db: Db,
    private readonly events: Events,
  ) {}

  @Get('tenant')
  async current() {
    const membership = currentTenant();
    const [tenant] = await this.db.tx.select().from(schema.tenants);
    const [billing] = await this.db.tx.select().from(schema.tenantBilling);
    const [logo] = await this.db.tx.select({ updatedAt: schema.tenantLogos.updatedAt }).from(schema.tenantLogos);
    const [receiptLogo] = await this.db.tx.select({ updatedAt: schema.tenantReceiptLogos.updatedAt }).from(schema.tenantReceiptLogos);
    return {
      tenant,
      // When the logo last changed, so pages can show it and refresh their copy; null without one.
      logoUpdatedAt: logo?.updatedAt ?? null,
      // The same for the separate receipt logo; receipts use the business logo without one.
      receiptLogoUpdatedAt: receiptLogo?.updatedAt ?? null,
      membership: {
        id: membership.membershipId,
        role: { id: membership.roleId, key: membership.roleKey },
        permissions: membership.permissions,
      },
      enabledModules: [...(await enabledModuleIds(this.db))],
      // Ample POS staff viewing read-only (the support view), and until when.
      support: membership.supportSessionId
        ? ((
            await this.db.tx
              .select({ expiresAt: schema.platformSupportSessions.expiresAt, reason: schema.platformSupportSessions.reason })
              .from(schema.platformSupportSessions)
              .where(eq(schema.platformSupportSessions.id, membership.supportSessionId))
          )[0] ?? null)
        : null,
      // Every member sees whether paid tools are read-only; only billing.manage sees the details.
      billing: billing
        ? {
            standing: standing(billing),
            trialEndsAt: billing.trialEndsAt,
            cancelAtPeriodEnd: billing.cancelAtPeriodEnd,
            currentPeriodEnd: billing.currentPeriodEnd,
          }
        : null,
    };
  }

  @RequirePermission('tenant.manage')
  @Patch('tenant')
  async update(@Body(new ZodPipe(updateTenantBody)) body: z.infer<typeof updateTenantBody>) {
    const { tenantId } = currentTenant();
    const [tenant] = await this.db.tx.update(schema.tenants).set({ name: body.name }).where(eq(schema.tenants.id, tenantId)).returning();
    await this.events.record('tenant.updated', { type: 'tenant', id: tenantId }, { name: body.name });
    return tenant;
  }

  /** The business's logo, for its members only. */
  @Get('tenant/logo')
  logo(@Res({ passthrough: true }) res: Response) {
    return this.serveLogo(LOGOS.business, res);
  }

  /** Sets the logo from a base64 PNG, JPEG or WebP of at most 1 MB. */
  @RequirePermission('tenant.manage')
  @Put('tenant/logo')
  setLogo(@Body(new ZodPipe(logoBody)) body: z.infer<typeof logoBody>) {
    return this.saveLogo(LOGOS.business, body.data);
  }

  @RequirePermission('tenant.manage')
  @Delete('tenant/logo')
  @HttpCode(204)
  async removeLogo() {
    await this.dropLogo(LOGOS.business);
  }

  /** The separate receipt logo, for members only; 404 when receipts use the business logo. */
  @Get('tenant/receipt-logo')
  receiptLogo(@Res({ passthrough: true }) res: Response) {
    return this.serveLogo(LOGOS.receipt, res);
  }

  /** Sets the receipt logo, with the same rules as the business logo. */
  @RequirePermission('tenant.manage')
  @Put('tenant/receipt-logo')
  setReceiptLogo(@Body(new ZodPipe(logoBody)) body: z.infer<typeof logoBody>) {
    return this.saveLogo(LOGOS.receipt, body.data);
  }

  /** Removes the receipt logo; receipts go back to the business logo. */
  @RequirePermission('tenant.manage')
  @Delete('tenant/receipt-logo')
  @HttpCode(204)
  async removeReceiptLogo() {
    await this.dropLogo(LOGOS.receipt);
  }

  private async serveLogo(kind: LogoKind, res: Response) {
    const [logo] = await this.db.tx.select().from(kind.table);
    if (!logo) throw new NotFoundException(`This business has no ${kind.noun}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    return new StreamableFile(Buffer.from(logo.bytes), { type: logo.contentType, length: logo.bytes.length });
  }

  private async saveLogo(kind: LogoKind, data: string) {
    const { tenantId } = currentTenant();
    const text = data.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new BadRequestException('The logo didn’t upload properly. Try again.');
    const bytes = Buffer.from(text, 'base64');
    if (bytes.length > LOGO_MAX_BYTES) throw new BadRequestException('The logo must be 1 MB or smaller');
    const contentType = sniffLogoType(bytes);
    if (!contentType) throw new BadRequestException('The logo must be a PNG, JPEG or WebP image');
    // It must also open as an image, since receipts print it.
    await prepareReceiptLogo(bytes).catch(() => {
      throw new BadRequestException('That image couldn’t be read. Try saving it again as a PNG or JPEG.');
    });
    const row = { tenantId, contentType, bytes, updatedBy: currentUserId(), updatedAt: new Date() };
    const [saved] = await this.db.tx
      .insert(kind.table)
      .values(row)
      .onConflictDoUpdate({ target: kind.table.tenantId, set: { contentType, bytes, updatedBy: row.updatedBy, updatedAt: row.updatedAt } })
      .returning({ updatedAt: kind.table.updatedAt });
    await this.events.audit(`tenant.${kind.event}_updated`, { type: 'tenant', id: tenantId }, { contentType, bytes: bytes.length });
    return { contentType, bytes: bytes.length, updatedAt: saved!.updatedAt };
  }

  private async dropLogo(kind: LogoKind) {
    const { tenantId } = currentTenant();
    const removed = await this.db.tx.delete(kind.table).where(eq(kind.table.tenantId, tenantId)).returning({ tenantId: kind.table.tenantId });
    if (removed.length) await this.events.audit(`tenant.${kind.event}_removed`, { type: 'tenant', id: tenantId });
  }

  /** What every receipt prints under the business name and at the bottom. */
  @RequireModule('pos')
  @RequirePermission('pos.receipts.manage')
  @Patch('tenant/receipt-settings')
  async updateReceiptSettings(@Body(new ZodPipe(receiptSettingsBody)) body: z.infer<typeof receiptSettingsBody>) {
    const { tenantId } = currentTenant();
    const [current] = await this.db.tx.select({ settings: schema.tenants.receiptSettings }).from(schema.tenants);
    let layout = resolveReceiptLayout(body.layout ? { layout: body.layout } : current?.settings);
    if (!body.layout) {
      // The older fields alone set those blocks' words.
      const words = { phone: body.phone, website: body.website, message: body.footer } as const;
      layout = layout.map((b) => (b.type in words ? { ...b, text: words[b.type as keyof typeof words] || undefined } : b));
      layout = resolveReceiptLayout({ layout });
    }
    const derived = { phone: layoutText(layout, 'phone'), website: layoutText(layout, 'website'), footer: layoutText(layout, 'message') };
    const settings = { layout, ...Object.fromEntries(Object.entries(derived).filter(([, v]) => v)) };
    await this.db.tx.update(schema.tenants).set({ receiptSettings: settings }).where(eq(schema.tenants.id, tenantId));
    await this.events.audit('tenant.receipt_settings_updated', { type: 'tenant', id: tenantId }, settings);
    return settings;
  }

  /** The menus for the admin hub: pages of enabled tools and of the business, grouped by job and filtered by permission. */
  @Get('navigation')
  async navigation() {
    const all = await this.menu();
    return { sections: all.filter((s) => s.title !== ACCOUNT_GROUP), account: all.find((s) => s.title === ACCOUNT_GROUP)?.items ?? [] };
  }

  /**
   * This person's sidebar links here, in their order. Links to pages they can no longer open
   * (a tool turned off, a permission taken away) drop out. `custom` is false until they choose.
   */
  @Get('quick-links')
  async quickLinks() {
    const allowed = await this.linkablePaths();
    const [row] = await this.db.tx
      .select({ paths: schema.memberQuickLinks.paths })
      .from(schema.memberQuickLinks)
      .where(eq(schema.memberQuickLinks.userId, currentUserId()));
    return { paths: (row?.paths ?? DEFAULT_QUICK_LINKS).filter((p) => allowed.has(p)), custom: Boolean(row) };
  }

  /** Saves this person's sidebar links. Only pages in their menu (or the dashboard) can be chosen. */
  @Put('quick-links')
  async setQuickLinks(@Body(new ZodPipe(quickLinksBody)) body: z.infer<typeof quickLinksBody>) {
    const allowed = await this.linkablePaths();
    if (body.paths.some((p) => !allowed.has(p))) throw new BadRequestException('One of those links isn’t a page you can open here');
    const row = { tenantId: currentTenant().tenantId, userId: currentUserId(), paths: body.paths, updatedAt: new Date() };
    await this.db.tx
      .insert(schema.memberQuickLinks)
      .values(row)
      .onConflictDoUpdate({ target: [schema.memberQuickLinks.tenantId, schema.memberQuickLinks.userId], set: { paths: row.paths, updatedAt: row.updatedAt } });
    return { paths: body.paths, custom: true };
  }

  /** Back to the standard links. */
  @Delete('quick-links')
  @HttpCode(204)
  async resetQuickLinks() {
    await this.db.tx.delete(schema.memberQuickLinks).where(eq(schema.memberQuickLinks.userId, currentUserId()));
  }

  /**
   * Counts a page this person opened, for ranking their dashboard quick actions. A detail page
   * counts for its menu page (/catalog/123 is Items); the dashboard and pages outside their
   * menu aren't counted. Only the page, the day and a count are kept, for 30 days.
   */
  @Post('quick-links/visits')
  @HttpCode(204)
  async recordVisit(@Body(new ZodPipe(visitBody)) body: z.infer<typeof visitBody>) {
    const allowed = [...(await this.linkablePaths())].filter((p) => p !== HOME);
    const page = allowed.filter((p) => body.path === p || body.path.startsWith(`${p}/`)).sort((a, b) => b.length - a.length)[0];
    if (!page) return;
    const v = schema.memberPageVisits;
    await this.db.tx
      .insert(v)
      .values({ tenantId: currentTenant().tenantId, userId: currentUserId(), path: page, day: sql`current_date`, visits: 1 })
      .onConflictDoUpdate({ target: [v.tenantId, v.userId, v.path, v.day], set: { visits: sql`${v.visits} + 1` } });
  }

  /** This person's most-opened pages over the last 30 days, most first (pages they can still open). */
  @Get('quick-links/ranked')
  async rankedLinks() {
    const allowed = await this.linkablePaths();
    const v = schema.memberPageVisits;
    const total = sql<number>`sum(${v.visits})`.mapWith(Number);
    const rows = await this.db.tx
      .select({ path: v.path, visits: total })
      .from(v)
      .where(and(eq(v.userId, currentUserId()), gte(v.day, sql`current_date - 30`)))
      .groupBy(v.path)
      .orderBy(desc(total), v.path)
      .limit(20);
    return { pages: rows.filter((r) => allowed.has(r.path) && r.path !== HOME).slice(0, 8) };
  }

  private async linkablePaths(): Promise<Set<string>> {
    return new Set([HOME, ...(await this.menu()).filter((s) => s.title !== ACCOUNT_GROUP).flatMap((s) => s.items.map((i) => i.path))]);
  }

  private async menu() {
    const { permissions } = currentTenant();
    const enabled = await enabledModuleIds(this.db);
    const visible = (item: { permission?: string; anyOf?: readonly string[] }) =>
      (!item.permission || hasPermission(permissions, item.permission)) && (!item.anyOf || item.anyOf.some((p) => hasPermission(permissions, p)));
    type Item = { label: string; path: string; moduleId?: string; alsoActive?: string[] };
    const groups = new Map<NavGroup, Item[]>(NAV_GROUPS.map((g) => [g, []]));
    for (const m of MODULES) {
      if (!enabled.has(m.id)) continue;
      for (const item of m.nav.filter(visible)) {
        groups.get(TOOL_PAGE_GROUP[item.path] ?? 'Misc')!.push({ label: item.label, path: item.path, moduleId: m.id });
      }
    }
    for (const { group, label, path, permission, alsoActive } of BUSINESS_PAGES) {
      if (visible({ permission })) groups.get(group)!.push({ label, path, ...(alsoActive ? { alsoActive } : {}) });
    }
    for (const [group, order] of Object.entries(GROUP_ORDER) as [NavGroup, string[]][]) {
      const rank = (path: string) => (order.includes(path) ? order.indexOf(path) : order.length);
      groups.get(group)!.sort((a, b) => rank(a.path) - rank(b.path));
    }
    return NAV_GROUPS.map((title) => ({ title, items: groups.get(title)! })).filter((s) => s.items.length > 0);
  }
}
