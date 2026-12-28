import { describe, expect, it } from 'vitest';
import { WooClient, WooError } from './client';
import { BlockedAddressError, publicOnlyLookup, safeWooFetch } from './safe-fetch';
import { normaliseStoreAddress, parseWooMoney } from './woo-sync.service';

describe('normaliseStoreAddress', () => {
  it('accepts https store addresses and keeps a WordPress sub-folder', () => {
    expect(normaliseStoreAddress('shop.example.com')).toBe('shop.example.com');
    expect(normaliseStoreAddress('https://Shop.Example.com/')).toBe('shop.example.com');
    expect(normaliseStoreAddress('https://example.com/store/wp-json/wc/v3')).toBe('example.com/store');
  });

  it('refuses plain http, IP addresses, local names, ports and credentials', () => {
    for (const bad of ['http://shop.example.com', 'https://10.0.0.5', 'https://[::1]', 'localhost', 'https://intranet', 'shop.example.com:8080', 'https://a:b@shop.example.com', 'https://shop.example.com/?x=1', '']) {
      expect(normaliseStoreAddress(bad)).toBeNull();
    }
  });
});

describe('parseWooMoney', () => {
  it('reads the store’s price strings into cents', () => {
    expect(parseWooMoney('12')).toBe(1200);
    expect(parseWooMoney('12.5')).toBe(1250);
    expect(parseWooMoney('12.50')).toBe(1250);
    expect(parseWooMoney('12.500')).toBe(1250);
    expect(parseWooMoney('12.505')).toBeNull();
    expect(parseWooMoney('')).toBeNull();
    expect(parseWooMoney('-1')).toBeNull();
  });
});

describe('safeWooFetch', () => {
  it('refuses plain http and private addresses before connecting', async () => {
    const send = safeWooFetch(false);
    await expect(send('http://shop.example.com/wp-json/wc/v3/products', { method: 'GET', headers: {} })).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(send('https://127.0.0.1/wp-json/wc/v3/products', { method: 'GET', headers: {} })).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(send('https://169.254.169.254/latest/meta-data', { method: 'GET', headers: {} })).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it('refuses host names that resolve to a private address', async () => {
    const err = await new Promise<Error | null>((resolve) => publicOnlyLookup('localhost', {}, (e) => resolve(e)));
    expect(err).toBeInstanceOf(BlockedAddressError);
  });

  it('reports a blocked address as a store error that is not retried', async () => {
    const client = new WooClient('https://127.0.0.1', 'ck_x', 'cs_x', safeWooFetch(false));
    const err = await client.currency().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WooError);
    expect((err as WooError).retryable).toBe(false);
  });
});
