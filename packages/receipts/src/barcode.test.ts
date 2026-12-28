import { describe, expect, it } from 'vitest';
import { code128Svg, code128Values, code128Widths, parseReceiptBarcode, receiptBarcodeValue } from './barcode';
import { receiptHtml, receiptText, resolveReceiptLayout, type Receipt } from './index';
import { receiptEscPos, receiptStar } from './printing';

const receipt: Receipt = {
  saleId: 's1',
  business: { name: 'Corner Cafe', phone: null, website: null, footer: null },
  location: { name: 'Main St', address: null, timezone: 'UTC' },
  receiptNumber: 1042,
  status: 'completed',
  issuedAt: '2026-11-25T12:00:00Z',
  cashier: null,
  currency: 'USD',
  lines: [{ description: 'Latte', quantity: 1, unitPriceMinor: 450, discountMinor: 0, totalMinor: 450 }],
  subtotalMinor: 450,
  discountMinor: 0,
  taxMinor: 0,
  totalMinor: 450,
  payments: [{ method: 'cash', amountMinor: 450, tenderedMinor: 500, changeMinor: 50 }],
  refunds: [],
};
const find = (hay: Uint8Array, needle: number[]) => [...hay].findIndex((_, i) => needle.every((b, j) => hay[i + j] === b));

describe('receipt barcode', () => {
  it('holds the receipt number, and reads back only from a receipt barcode', () => {
    expect(receiptBarcodeValue(1042)).toBe('RCPT1042');
    expect(parseReceiptBarcode('RCPT1042')).toBe(1042);
    expect(parseReceiptBarcode(' rcpt7 ')).toBe(7);
    for (const s of ['1042', 'RCPT', 'RCPT0', 'RCPT-1', 'RCPT12a', 'XRCPT1', '012345678905']) expect(parseReceiptBarcode(s)).toBeNull();
  });

  it('encodes Code 128 set B with the right check digit', () => {
    // Start B, "R" "C" "P" "T" "1", check, stop. Check: (104 + 50·1 + 35·2 + 48·3 + 52·4 + 17·5) % 103 = 661 % 103 = 43.
    expect(code128Values('RCPT1')).toEqual([104, 50, 35, 48, 52, 17, 43, 106]);
    // Every symbol is 11 modules wide, the stop 13.
    expect(code128Widths('RCPT1042').reduce((a, b) => a + b, 0)).toBe(11 * 10 + 13);
    expect(() => code128Values('café')).toThrow();
    const svg = code128Svg('RCPT1');
    expect(svg).toContain('viewBox="0 0 110 40"'); // quiet 10 + (7 symbols × 11 + stop 13) + quiet 10
    expect(svg.match(/M/g)).toHaveLength(code128Widths('RCPT1').length / 2 + 0.5);
  });

  it('is in the default layout and on printed and emailed receipts, but not on voided or unfinished ones', () => {
    expect(resolveReceiptLayout(null).map((b) => b.type)).toContain('barcode');
    const html = receiptHtml(receipt);
    expect(html).toContain('aria-label="RCPT1042"');
    expect(html).toContain('>RCPT1042</p>');
    expect(receiptText(receipt)).not.toContain('RCPT');
    expect(receiptHtml({ ...receipt, status: 'voided' })).not.toContain('RCPT');
    expect(receiptHtml({ ...receipt, receiptNumber: null })).not.toContain('<svg');
    const hidden = resolveReceiptLayout({ layout: [{ id: 'items', type: 'items' }, { id: 'totals', type: 'totals' }, { id: 'barcode', type: 'barcode', hidden: true }] });
    expect(receiptHtml({ ...receipt, layout: hidden })).not.toContain('<svg');
  });

  it('prints on ESC/POS and Star printers where the layout puts it', () => {
    const esc = receiptEscPos(receipt);
    const gsk = [0x1d, 0x6b, 73, 10, ...Array.from('{BRCPT1042', (c) => c.charCodeAt(0))];
    expect(find(esc, gsk)).toBeGreaterThan(find(esc, Array.from('Latte', (c) => c.charCodeAt(0))));
    expect(String.fromCharCode(...esc)).not.toMatch(/logo|barcode/);

    const star = receiptStar(receipt);
    expect(find(star, [0x1b, 0x62, 6, 2, 2, 80, ...Array.from('RCPT1042', (c) => c.charCodeAt(0)), 0x1e])).toBeGreaterThan(0);
    expect(String.fromCharCode(...star)).not.toMatch(/logo|barcode/);

    const voided = receiptEscPos({ ...receipt, status: 'voided' });
    expect(find(voided, [0x1d, 0x6b])).toBe(-1);
  });
});
