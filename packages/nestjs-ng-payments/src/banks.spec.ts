import { bankCodeFor, possibleBanks } from './banks';

describe('banks', () => {
  it('translates a bank to each provider\'s own code', () => {
    expect(bankCodeFor('PAYSTACK', 'kuda')).toBe('50211');
    expect(bankCodeFor('FLUTTERWAVE', 'kuda')).toBe('090267');
    expect(bankCodeFor('FLUTTERWAVE', 'lotus')).toBe('000029');
    expect(() => bankCodeFor('PAYSTACK', 'nope')).toThrow('Unknown bank');
  });

  it('guesses banks from an account number using only known CBN codes', () => {
    const banks = possibleBanks('0000014579').map((bank) => bank.id);
    expect(banks).toContain('first-bank');
    expect(banks).not.toContain('kuda');
  });
});
