import { Inject, Injectable, Logger } from '@nestjs/common';
import { AwsClient } from 'aws4fetch';
import { APP_CONFIG, type AppConfig } from '../core/config';

/** Where Ample POS keeps the photos uploaded in it: Cloudflare R2 when configured, otherwise the database. */
export const PHOTO_STORE = Symbol('PHOTO_STORE');

export interface PhotoStore {
  /** False: photos stay in the database. */
  readonly enabled: boolean;
  /** Saves an object; throws if R2 refuses it. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Removes an object; never throws (a leftover object is only wasted space). */
  remove(key: string): Promise<void>;
  /** The object's public address. */
  publicUrl(key: string): string;
}

/** The large copy and the list's small copy of a stored photo. */
export const photoObjects = (storageKey: string) => ({ full: `${storageKey}.webp`, thumb: `${storageKey}-thumb.webp` });

/** Cloudflare R2 through its S3 API. Objects are written once and never change, so they can be cached for a year. */
@Injectable()
export class R2PhotoStore implements PhotoStore {
  private readonly log = new Logger('PhotoStore');
  private readonly client: AwsClient | null;
  private readonly endpoint: string;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.client =
      config.R2_ACCOUNT_ID && config.R2_ACCESS_KEY_ID && config.R2_SECRET_ACCESS_KEY
        ? new AwsClient({ accessKeyId: config.R2_ACCESS_KEY_ID, secretAccessKey: config.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' })
        : null;
    this.endpoint = `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${config.R2_BUCKET}`;
  }

  get enabled() {
    return this.client !== null;
  }

  async put(key: string, body: Buffer, contentType: string) {
    const res = await this.client!.fetch(`${this.endpoint}/${key}`, {
      method: 'PUT',
      body,
      headers: { 'Content-Type': contentType, 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
    // The response may carry R2's error details; they're logged, never shown to the person uploading.
    if (!res.ok) {
      this.log.error(`R2 refused an upload: HTTP ${res.status}`);
      throw new Error('The photo couldn’t be saved. Try again in a moment.');
    }
  }

  async remove(key: string) {
    try {
      const res = await this.client!.fetch(`${this.endpoint}/${key}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) this.log.warn(`R2 didn't remove an object: HTTP ${res.status}`);
    } catch (err) {
      this.log.warn(`R2 didn't remove an object: ${(err as Error).message}`);
    }
  }

  publicUrl(key: string) {
    return `${this.config.R2_PUBLIC_URL}/${key}`;
  }
}
