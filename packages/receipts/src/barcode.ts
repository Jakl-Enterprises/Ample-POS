/**
 * The barcode printed on receipts: the receipt number in Code 128 (set B), so a
 * scanner at the register can bring the sale up for a return. Prefixed so it
 * can't be mistaken for a product's barcode or SKU.
 */

const PREFIX = 'RCPT';

/** What the receipt barcode holds: "RCPT1042". */
export function receiptBarcodeValue(receiptNumber: number): string {
  return `${PREFIX}${receiptNumber}`;
}

/** The receipt number from a scanned receipt barcode, or null if it isn't one. */
export function parseReceiptBarcode(scanned: string): number | null {
  const m = /^RCPT(\d{1,15})$/i.exec(scanned.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// Bar and space widths (in modules) for Code 128 symbol values 0-106.
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** Code 128 set B: the symbol values, start and check digit and stop included. Printable ASCII only. */
export function code128Values(data: string): number[] {
  if (!data || !/^[\x20-\x7e]+$/.test(data)) throw new Error('Code 128 set B takes printable ASCII');
  const values = [START_B, ...Array.from(data, (c) => c.charCodeAt(0) - 32)];
  const check = values.reduce((sum, v, i) => sum + v * (i === 0 ? 1 : i), 0) % 103;
  return [...values, check, STOP];
}

/** Alternating bar and space widths, starting with a bar. */
export function code128Widths(data: string): number[] {
  return code128Values(data).flatMap((v) => Array.from(PATTERNS[v]!, Number));
}

/** The barcode as an inline SVG, with a quiet zone either side; scales to its container's width. */
export function code128Svg(data: string, options: { height?: number } = {}): string {
  const quiet = 10;
  const height = options.height ?? 40;
  const widths = code128Widths(data);
  let x = quiet;
  const bars: string[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push(`M${x} 0h${w}v${height}h-${w}z`);
    x += w;
  });
  const total = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="${data}"><path d="${bars.join('')}" fill="#000"/></svg>`;
}
