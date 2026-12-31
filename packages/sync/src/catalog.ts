import type { ApiClient } from './api-client';

export interface CatalogVariant {
  id: string;
  productId: string;
  productName: string;
  name: string;
  sku: string | null;
  /** What the register charges today: the sale price while one is in effect (filled from `currentPriceMinor`). */
  priceMinor: number;
  trackInventory: boolean;
  barcodes: string[];
}

/** Downloads every active variant, page by page. */
export async function downloadCatalog(api: ApiClient, pageSize = 2000): Promise<CatalogVariant[]> {
  const all: CatalogVariant[] = [];
  let after: string | null = null;
  do {
    const query: string = `?limit=${pageSize}${after ? `&after=${after}` : ''}`;
    const page: { variants: (CatalogVariant & { currentPriceMinor?: number })[]; next: string | null } = await api.get(`/catalog/variants${query}`);
    // Servers before sale prices send only the regular price.
    all.push(...page.variants.map(({ currentPriceMinor, ...v }) => ({ ...v, priceMinor: currentPriceMinor ?? v.priceMinor })));
    after = page.next;
  } while (after);
  return all;
}

/** A register button as the server lists it: the product, and its active variants in their order. */
export interface RegisterButtonRef {
  productId: string;
  variantIds: string[];
}

/** The register buttons the business chose, in its order (`GET /catalog/quick-keys`). */
export async function downloadRegisterButtons(api: ApiClient): Promise<RegisterButtonRef[]> {
  const res = await api.get<{ items: { id: string; variants: { id: string }[] }[] }>('/catalog/quick-keys');
  return res.items.map((i) => ({ productId: i.id, variantIds: i.variants.map((v) => v.id) }));
}

/** A button ready to show: its variants come from the local catalog, so prices match what scanning charges. */
export interface RegisterButton {
  productId: string;
  name: string;
  variants: CatalogVariant[];
}

/**
 * Turns the saved button list into buttons, using the local catalog. A variant the
 * catalog doesn't have (archived since, or not downloaded yet) is left out, and a
 * button with none left is skipped.
 */
export function registerButtons(refs: RegisterButtonRef[], catalog: CatalogIndex): RegisterButton[] {
  const out: RegisterButton[] = [];
  for (const ref of refs) {
    const variants = ref.variantIds.map((id) => catalog.byId(id)).filter((v): v is CatalogVariant => !!v);
    if (variants.length) out.push({ productId: ref.productId, name: variants[0]!.productName, variants });
  }
  return out;
}

export function variantLabel(v: { productName: string; name: string }): string {
  return v.name === 'Default' ? v.productName : `${v.productName} — ${v.name}`;
}

/** In-memory scan lookup: exact barcode first, then case-insensitive SKU. */
export class CatalogIndex {
  private readonly byBarcode = new Map<string, CatalogVariant>();
  private readonly bySku = new Map<string, CatalogVariant>();
  private readonly byVariantId = new Map<string, CatalogVariant>();
  private readonly all: CatalogVariant[];
  readonly size: number;

  constructor(variants: CatalogVariant[]) {
    this.size = variants.length;
    this.all = variants;
    for (const v of variants) {
      for (const code of v.barcodes) this.byBarcode.set(code, v);
      if (v.sku) this.bySku.set(v.sku.toLowerCase(), v);
      this.byVariantId.set(v.id, v);
    }
  }

  /** Name search for items without a barcode at hand: every word must match. */
  search(query: string, limit = 30): CatalogVariant[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out: CatalogVariant[] = [];
    for (const v of this.all) {
      const text = `${v.productName} ${v.name} ${v.sku ?? ''}`.toLowerCase();
      if (words.every((w) => text.includes(w)) && out.push(v) >= limit) break;
    }
    return out;
  }

  byId(variantId: string): CatalogVariant | null {
    return this.byVariantId.get(variantId) ?? null;
  }

  find(code: string): CatalogVariant | null {
    const trimmed = code.trim();
    return this.byBarcode.get(trimmed) ?? this.bySku.get(trimmed.toLowerCase()) ?? null;
  }
}
