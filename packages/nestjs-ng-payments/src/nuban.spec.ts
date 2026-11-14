import { isValidNuban, nubanCheckDigit, possibleBankCodes } from './nuban';

describe('nuban', () => {
  it('matches the worked example in the CBN NUBAN circular', () => {
    expect(nubanCheckDigit('011', '000001457')).toBe(9);
    expect(isValidNuban('0000014579', '011')).toBe(true);
  });

  it('treats 3-digit, 5-digit and 6-digit codes as the standard says', () => {
    expect(nubanCheckDigit('011', '000001457')).toBe(nubanCheckDigit('000011', '000001457'));
    expect(nubanCheckDigit('50547', '000001457')).toBe(nubanCheckDigit('950547', '000001457'));
    expect(() => nubanCheckDigit('11', '000001457')).toThrow('Bank code');
  });

  it('catches every single-digit typo', () => {
    const valid = '0000014579';
    for (let position = 0; position < 10; position++) {
      for (let digit = 0; digit <= 9; digit++) {
        if (String(digit) === valid[position]) continue;
        const typo = valid.slice(0, position) + digit + valid.slice(position + 1);
        expect(isValidNuban(typo, '011')).toBe(false);
      }
    }
  });

  it('rejects anything that is not 10 digits', () => {
    expect(isValidNuban('000001457', '011')).toBe(false);
    expect(isValidNuban('00000145790', '011')).toBe(false);
    expect(isValidNuban('000001457a', '011')).toBe(false);
  });

  it('narrows the banks an account number could belong to', () => {
    expect(possibleBankCodes('0000014579', ['011', '044', '058', '057', '033'])).toContain('011');
  });
});
