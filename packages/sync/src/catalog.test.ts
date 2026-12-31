import { describe, expect, it } from 'vitest';
import { ApiClient, downloadCatalog } from './index';

const variant = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  productId: 'p',
  productName: 'Mug',
  name: 'Default',
  sku: null,
  priceMinor: 2000,
  trackInventory: true,
  barcodes: [],
  ...extra,
});

describe('downloadCatalog', () => {
  it('keeps the price the register charges today: the sale price while one is in effect', async () => {
    const body = { variants: [variant('a', { currentPriceMinor: 1500 }), variant('b', { currentPriceMinor: 2000 }), variant('c')], next: null };
    const api = new ApiClient({ baseUrl: 'http://pos.test', fetch: async () => new Response(JSON.stringify(body), { status: 200 }) });
    const catalog = await downloadCatalog(api);
    expect(catalog.map((v) => [v.id, v.priceMinor])).toEqual([
      ['a', 1500],
      ['b', 2000],
      ['c', 2000],
    ]);
    expect(catalog[0]).not.toHaveProperty('currentPriceMinor');
  });
});
