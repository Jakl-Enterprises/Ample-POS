/**
 * One-time move of item photos kept in the database to Cloudflare R2, for every business.
 *
 *   node dist/photos-to-r2.js            (dry run: counts what would move)
 *   node dist/photos-to-r2.js --apply    (uploads, and points each photo at its R2 copy)
 *
 * Needs ADMIN_DATABASE_URL (it reads every business's photos) and the R2_* settings. It never deletes: each photo
 * keeps its database copy as a backup, so it can be run again safely (already moved photos are skipped). Clearing
 * the database copies is a separate step, after confirming a database backup.
 */
import { createDb, schema } from '@pos/db';
import { and, asc, gt, isNull, isNotNull, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './core/config';
import { photoObjects, R2PhotoStore } from './catalog/photo-store';

async function main() {
  const apply = process.argv.includes('--apply');
  const adminUrl = process.env.ADMIN_DATABASE_URL;
  if (!adminUrl) throw new Error('Set ADMIN_DATABASE_URL');
  const config = loadConfig({ ...process.env, DATABASE_URL: process.env.DATABASE_URL ?? adminUrl });
  const store = new R2PhotoStore(config);
  if (!store.enabled) throw new Error('Set the R2_* settings first');

  const { db, close } = createDb(adminUrl, { max: 2 });
  const i = schema.productImages;
  let moved = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  try {
    for (;;) {
      // A page at a time, by id, so memory stays small however many photos there are.
      const page = await db
        .select({ id: i.id, tenantId: i.tenantId, productId: i.productId, bytes: i.bytes, thumb: i.thumb })
        .from(i)
        .where(and(isNull(i.storageKey), isNull(i.externalUrl), isNotNull(i.bytes), gt(i.id, after)))
        .orderBy(asc(i.id))
        .limit(50);
      if (!page.length) break;
      for (const photo of page) {
        after = photo.id;
        if (!apply) {
          moved++;
          continue;
        }
        const storageKey = `${photo.tenantId}/${photo.productId}/${randomUUID()}`;
        const objects = photoObjects(storageKey);
        await store.put(objects.full, photo.bytes!, 'image/webp');
        await store.put(objects.thumb, photo.thumb!, 'image/webp');
        // Only if it's still unmoved (a second run at the same time can't point it twice).
        const updated = await db
          .update(i)
          .set({ storageKey, externalUrl: store.publicUrl(objects.full) })
          .where(and(eq(i.id, photo.id), isNull(i.storageKey)))
          .returning({ id: i.id });
        if (updated.length) moved++;
        else {
          await store.remove(objects.full);
          await store.remove(objects.thumb);
        }
      }
    }
  } finally {
    await close();
  }
  console.log(apply ? `Moved ${moved} photos to R2 (their database copies are kept).` : `Dry run: ${moved} photos would move. Run with --apply to move them.`);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
