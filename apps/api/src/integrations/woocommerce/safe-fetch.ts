import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isPrivateAddress } from '../../developer/webhook-dispatcher';

/** What the WooCommerce client needs from fetch; tests swap in a fake store. */
export type WooFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;

export const WOO_FETCH = Symbol('WOO_FETCH');

const TIMEOUT_MS = 20_000;
/** A page of 100 products with variations listed is well under this. */
const MAX_BODY_BYTES = 20 * 1024 * 1024;

export class BlockedAddressError extends Error {}

/**
 * Resolves the host and refuses private, loopback and link-local addresses.
 * Used as the socket's own lookup, so the address checked is the address
 * connected to (no gap for DNS rebinding).
 */
export const publicOnlyLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = addresses as unknown as LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (!list.length || bad) return callback(new BlockedAddressError(`${hostname} is on a private network`), '', 0);
    if (options.all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
};

/**
 * The real sender for store connections: HTTPS only, no redirects, a time
 * limit and a size limit, and (unless allowPrivate) never an address on a
 * private network, so a store address can't be used to reach Ample POS's own
 * infrastructure.
 */
export function safeWooFetch(allowPrivate: boolean): WooFetch {
  return (url, init) =>
    new Promise<Response>((resolve, reject) => {
      const target = new URL(url);
      if (target.protocol !== 'https:') return reject(new BlockedAddressError('Store addresses must use https'));
      const host = target.hostname.replace(/^\[|\]$/g, '');
      if (!allowPrivate && isIP(host) && isPrivateAddress(host)) return reject(new BlockedAddressError(`${host} is on a private network`));
      const req = request(
        target,
        {
          method: init.method,
          headers: { ...init.headers, ...(init.body ? { 'content-length': Buffer.byteLength(init.body).toString() } : {}) },
          lookup: allowPrivate ? undefined : publicOnlyLookup,
          timeout: TIMEOUT_MS,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > MAX_BODY_BYTES) {
              req.destroy(new Error('The store sent too much data'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () => {
            const headers = new Headers();
            for (const [k, v] of Object.entries(res.headers)) if (typeof v === 'string') headers.set(k, v);
            const status = res.statusCode ?? 502;
            const empty = status === 204 || status === 304 || (status >= 100 && status < 200);
            resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers }));
          });
          res.on('error', reject);
        },
      );
      req.on('timeout', () => req.destroy(new Error('The store took too long to answer')));
      req.on('error', reject);
      if (init.body) req.write(init.body);
      req.end();
    });
}
