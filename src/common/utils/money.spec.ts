import { toCents, toDecimal, isValidDecimal } from './money';

describe('money helpers (integer cents)', () => {
  it('converts decimal strings to cents', () => {
    expect(toCents('19.99')).toBe(1999);
    expect(toCents('0')).toBe(0);
    expect(toCents('0.01')).toBe(1);
    expect(toCents('129')).toBe(12900);
    expect(toCents('44.0')).toBe(4400);
  });

  it('converts cents back to decimal strings', () => {
    expect(toDecimal(1999)).toBe('19.99');
    expect(toDecimal(0)).toBe('0.00');
    expect(toDecimal(499)).toBe('4.99');
  });

  it('rejects malformed money values', () => {
    expect(() => toCents('19.999')).toThrow();
    expect(() => toCents('-5')).toThrow();
    expect(() => toCents('abc')).toThrow();
    expect(() => toCents('1,000')).toThrow();
  });

  it('validates decimals without throwing', () => {
    expect(isValidDecimal('19.99')).toBe(true);
    expect(isValidDecimal('0')).toBe(true);
    expect(isValidDecimal('19.999')).toBe(false);
    expect(isValidDecimal('-1')).toBe(false);
  });

  it('avoids floating point drift (the classic $0.1+$0.2 case)', () => {
    expect(toCents(0.1) + toCents(0.2)).toBe(30);
    expect(toDecimal(toCents(0.1) + toCents(0.2))).toBe('0.30');
  });
});