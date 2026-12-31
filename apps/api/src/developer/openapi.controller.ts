import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../core/decorators';

/**
 * A machine-readable description (OpenAPI 3.1) of the endpoints another app uses to sync with a business:
 * pushing items and stock in, reading the catalog, and following changes. Public: it describes the API, holds
 * no business data, and every endpoint it lists still needs an API key. Served at /api/openapi.json.
 * Keep it in step with integrations.controller.ts (test/hub-sync.e2e.test.ts checks the item fields).
 */
@Controller()
export class OpenApiController {
  @Public()
  @Get('openapi.json')
  @Header('Cache-Control', 'public, max-age=300')
  spec() {
    return SPEC;
  }
}

const money = (description: string) => ({ type: 'integer', minimum: 0, description: `${description} In cents: 2800 is $28.00.` });
const nullable = (schema: Record<string, unknown>) => ({ ...schema, type: [schema.type as string, 'null'] });
const day = (description: string) => ({ type: ['string', 'null'], format: 'date', description: `${description} YYYY-MM-DD, a day in the store's time zone.` });
const measure = (description: string) => ({ type: ['number', 'null'], minimum: 0, description });
const error = { description: 'Not valid: `message` says why, `issues` names the fields.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const auth = {
  401: { description: 'Missing, wrong or revoked API key.' },
  403: { description: 'The key is read-only, or lacks the permission this needs.' },
};

const itemRow = {
  type: 'object',
  required: ['sku', 'name', 'priceMinor'],
  description:
    'One item, matched by sku (case-insensitive): created when new, updated when it exists. Optional fields left out stay as they are; null clears them.',
  properties: {
    sku: { type: 'string', minLength: 1, maxLength: 64, description: 'The Item #. How items are matched.' },
    name: { type: 'string', minLength: 1, maxLength: 200, description: 'Item name.' },
    variantName: { type: 'string', maxLength: 100, description: 'Variant name such as "Large". Defaults to "Default".' },
    description: { type: ['string', 'null'], maxLength: 5000, description: 'Item description.' },
    category: { type: ['string', 'null'], maxLength: 100, description: 'Category 1.' },
    category2: { type: ['string', 'null'], maxLength: 100, description: 'Category 2.' },
    condition: { type: ['string', 'null'], maxLength: 50, description: 'Condition, e.g. New, Open box, Used.' },
    priceMinor: money('The regular price.'),
    costMinor: nullable(money('What the item costs the business.')),
    salePriceMinor: nullable(money('Charged at the register instead of the price while the sale is on.')),
    saleStartsOn: day('First day of the sale; null for no start.'),
    saleEndsOn: day('Last day of the sale (inclusive); null to run until removed.'),
    retailMinor: nullable(money('Retail ("compare at") price, for tags and the web store. Never charged.')),
    weightLb: measure('Weight in pounds.'),
    lengthIn: measure('Length in inches.'),
    widthIn: measure('Width in inches.'),
    heightIn: measure('Height in inches.'),
    barcodes: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 64 }, description: 'UPCs and other barcodes; replaces the item\'s barcodes when sent.' },
    trackInventory: { type: 'boolean', description: 'Whether stock is counted. Defaults to true.' },
    status: { type: 'string', enum: ['active', 'archived'], description: 'archived hides the item from the list and the register and keeps its history. Items are never deleted.' },
    vendorName: { type: ['string', 'null'], maxLength: 200, description: 'The main vendor. Created in Suppliers when it\'s new (matched by name, case-insensitive). null removes the main vendor.' },
    vendorSku: { type: ['string', 'null'], maxLength: 100, description: 'The vendor\'s item number. Needs vendorName.' },
    onHand: { type: 'integer', minimum: -1000000, maximum: 1000000, description: 'Quantity on hand at the store, set to this number (not added). Recorded as a stock adjustment.' },
    imageUrls: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', format: 'uri', maxLength: 2048, pattern: '^https://' },
      description:
        'Photo links, main photo first; replaces the links sent before ([] removes them). Shown straight from your image host (Ample never downloads them): https on a named host only. Photos uploaded in Ample stay, after these; at most 10 photos in all.',
    },
  },
};

const SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'Ample POS API',
    version: '1.0.0',
    description:
      'Sync another app (a hub, an ERP, a supplier feed) with one business on Ample POS. Create an API key in the business dashboard under API & webhooks and send it as a bearer token. Amounts are in cents. Human-readable guide: /developers.',
  },
  servers: [{ url: '/api', description: 'The business\'s Ample POS address, e.g. https://amplepos.net/api' }],
  security: [{ apiKey: [] }],
  components: {
    securitySchemes: {
      apiKey: { type: 'http', scheme: 'bearer', description: 'An Ample POS API key (ak_…). It belongs to one business; no business header is needed.' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          issues: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } },
        },
      },
      ItemRow: itemRow,
    },
  },
  paths: {
    '/integrations/products/upsert': {
      post: {
        summary: 'Create or update items by Item #',
        description:
          'Up to 500 items per call. Each row saves or fails on its own. Stock (onHand) for the rows that saved is set at the store as one adjustment. Needs catalog.manage (and inventory.adjust for onHand).',
        operationId: 'upsertProducts',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['products'],
                properties: {
                  products: { type: 'array', minItems: 1, maxItems: 500, items: itemRow },
                  locationId: { type: 'string', format: 'uuid', description: 'The store for onHand. Needed only when the business has more than one open store (see GET /locations).' },
                },
              },
              example: {
                products: [
                  {
                    sku: '108346',
                    name: 'Yuri Nuri Marine Collagen Daily',
                    description: 'Anti-Aging Serum, 1.01 fl oz, 2-pack',
                    category: 'Beauty & Personal Care',
                    category2: 'Beauty',
                    condition: 'New',
                    priceMinor: 2800,
                    costMinor: 1150,
                    salePriceMinor: null,
                    retailMinor: null,
                    barcodes: ['5056884100423'],
                    vendorName: 'Costco',
                    vendorSku: '2102491',
                    onHand: 1,
                    status: 'active',
                    imageUrls: ['https://images.example.com/108346-1.jpg'],
                  },
                ],
              },
            },
          },
        },
        responses: {
          200: {
            description: 'What happened to each row.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    created: { type: 'integer' },
                    updated: { type: 'integer' },
                    errors: { type: 'integer' },
                    results: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          sku: { type: 'string' },
                          status: { type: 'string', enum: ['created', 'updated', 'error'] },
                          productId: { type: 'string', format: 'uuid' },
                          variantId: { type: 'string', format: 'uuid' },
                          error: { type: 'string', description: 'Why the row didn\'t save.' },
                          warnings: { type: 'array', items: { type: 'string' }, description: 'What didn\'t apply although the row saved, e.g. stock for an untracked item.' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          400: error,
          ...auth,
        },
      },
    },
    '/integrations/inventory/levels': {
      post: {
        summary: 'Set quantities on hand at a store',
        description: 'Up to 1,000 rows, each by sku or variantId, set to the number given (not added). Recorded as one stock adjustment. Needs inventory.adjust.',
        operationId: 'setInventoryLevels',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['locationId', 'levels'],
                properties: {
                  locationId: { type: 'string', format: 'uuid' },
                  levels: {
                    type: 'array',
                    minItems: 1,
                    maxItems: 1000,
                    items: {
                      type: 'object',
                      required: ['onHand'],
                      properties: { sku: { type: 'string' }, variantId: { type: 'string', format: 'uuid' }, onHand: { type: 'integer' } },
                    },
                  },
                  note: { type: 'string', maxLength: 500 },
                  idempotencyKey: { type: 'string', minLength: 8, maxLength: 100, description: 'Send the same key to retry safely without applying twice.' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'set, unchanged or error for each row.' }, 400: error, ...auth },
      },
    },
    '/locations': { get: { summary: 'Stores and their time zones', operationId: 'listLocations', responses: { 200: { description: 'The business\'s locations.' }, ...auth } } },
    '/catalog/products': {
      get: {
        summary: 'Items with their variants',
        operationId: 'listProducts',
        parameters: [
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'archived', 'all'] } },
          { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200 } },
          { name: 'offset', in: 'query', schema: { type: 'integer' } },
        ],
        responses: { 200: { description: 'Items; each variant has priceMinor (regular) and currentPriceMinor (charged today).' }, ...auth },
      },
    },
    '/catalog/products/{id}': {
      get: {
        summary: 'One item',
        operationId: 'getProduct',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'The item with its variants.' }, 404: { description: 'Not found.' }, ...auth },
      },
    },
    '/catalog/products/{id}/images': {
      get: {
        summary: 'An item\'s photos, main first',
        operationId: 'listProductImages',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'Photos; url is set for a linked photo.' }, ...auth },
      },
    },
    '/catalog/lookup': {
      get: {
        summary: 'Find a variant by Item # or barcode',
        operationId: 'lookupVariant',
        parameters: [{ name: 'code', in: 'query', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The variant.' }, 404: { description: 'No match.' }, ...auth },
      },
    },
    '/catalog/variants': {
      get: {
        summary: 'Every sellable variant, paged',
        operationId: 'exportVariants',
        parameters: [
          { name: 'after', in: 'query', schema: { type: 'string', format: 'uuid' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 5000 } },
        ],
        responses: { 200: { description: 'variants and next (pass as after).' }, ...auth },
      },
    },
    '/events': {
      get: {
        summary: 'Changes since the last one you saw',
        operationId: 'listEvents',
        parameters: [
          { name: 'after', in: 'query', schema: { type: 'string' } },
          { name: 'types', in: 'query', schema: { type: 'string' }, description: 'Comma-separated event types.' },
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
        ],
        responses: { 200: { description: 'Events oldest first, with next and hasMore.' }, ...auth },
      },
    },
    '/webhooks': {
      post: {
        summary: 'Get changes pushed to your app',
        description: 'Needs api.manage. The response includes the signing secret, shown once.',
        operationId: 'createWebhook',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['url', 'events'], properties: { url: { type: 'string', format: 'uri' }, events: { type: 'array', items: { type: 'string' } } } } } },
        },
        responses: { 201: { description: 'The webhook and its secret.' }, 400: error, ...auth },
      },
    },
  },
};
