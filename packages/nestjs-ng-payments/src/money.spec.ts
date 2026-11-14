import { formatNaira, toKobo, toNaira } from './money';

describe('money', () => {
  it('converts naira to kobo without floating point errors', () => {
    expect(toKobo('5,600.50')).toBe(560050);
    expect(toKobo('0.29')).toBe(29);
    expect(toKobo(5600.5)).toBe(560050);
    expect(toKobo('₦1,000')).toBe(100000);
    expect(toKobo('-10.75')).toBe(-1075);
  });

  it('rejects amounts that are not naira', () => {
    expect(() => toKobo('12.345')).toThrow('Invalid naira amount');
    expect(() => toKobo('abc')).toThrow('Invalid naira amount');
  });

  it('converts kobo back to naira and formats it', () => {
    expect(toNaira(560050)).toBe('5600.50');
    expect(toNaira(-1075)).toBe('-10.75');
    expect(toNaira(5)).toBe('0.05');
    expect(formatNaira(560050)).toContain('5,600.50');
    expect(() => toNaira(10.5)).toThrow('whole kobo');
  });
});
