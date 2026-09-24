/**
 * Money helpers.
 *
 * All monetary values are stored as INTEGER CENTS in the database and API
 * manipulation happens with decimal strings ("19.99"). This avoids binary
 * floating point rounding errors — the classic "$0.1 + $0.2 == 0.3000...4"
 * problem — without needing a BigDecimal library.
 *
 *   decimal "19.99"  ──toCents()──▶  1999 (int, DB/domain)
 *   1999 (int)       ──toDecimal()──▶  "19.99"  (presentation)
 */

export const MAX_DECIMAL_PATTERN = /^\d+(\.\d{1,2})?$/;

export function isValidDecimal(value: string | number): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0;
  return MAX_DECIMAL_PATTERN.test(value);
}

/** "19.99" | 19.99 ──> 1999. Throws if the value is not a valid non-negative decimal. */
export function toCents(value: string | number): number {
  if (!isValidDecimal(value)) {
    throw new Error(`Invalid money value: "${value}". Expected a non-negative decimal with up to 2 places.`);
  }
  const s = typeof value === 'number' ? value.toFixed(2) : value.trim();
  return Math.round(parseFloat(s) * 100);
}

/** 1999 ──> "19.99" */
export function toDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}