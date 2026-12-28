import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Db } from '../core/database';
import { OutboxWorker } from '../worker/outbox.worker';

const HOUR = 3_600_000;

/** Page-visit counts are kept for 30 days; older ones are deleted, checked every few hours. */
@Injectable()
export class PageVisitsJobs implements OnModuleInit {
  constructor(
    private readonly worker: OutboxWorker,
    private readonly db: Db,
  ) {}

  onModuleInit() {
    this.worker.every('page-visits-prune', 6 * HOUR, () => this.prune().then(() => undefined));
  }

  async prune(): Promise<number> {
    const [row] = await this.db.pool.execute<{ pruned: number }>(sql`select app_prune_page_visits() as pruned`);
    return Number(row?.pruned ?? 0);
  }
}
