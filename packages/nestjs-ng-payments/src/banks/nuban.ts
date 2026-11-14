const weights = [3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3];

function institutionCode(bankCode: string) {
  if (/^\d{3}$/.test(bankCode)) return `000${bankCode}`;
  if (/^\d{5}$/.test(bankCode)) return `9${bankCode}`;
  if (/^\d{6}$/.test(bankCode)) return bankCode;
  throw new Error(`Bank code must be 3, 5 or 6 digits, got ${bankCode}`);
}

/**
 * Check digit for a NUBAN, per the CBN standard: 3-digit bank codes are padded to `000xxx`,
 * 5-digit codes for other institutions become `9xxxxx`.
 */
export function nubanCheckDigit(bankCode: string, serial: string) {
  if (!/^\d{9}$/.test(serial)) throw new Error('Serial number must be 9 digits');
  const digits = institutionCode(bankCode) + serial;
  const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * weights[index], 0);
  return (10 - (sum % 10)) % 10;
}

/** True when a 10-digit account number has a valid NUBAN check digit for the bank. It does not prove the account exists. */
export function isValidNuban(accountNumber: string, bankCode: string) {
  if (!/^\d{10}$/.test(accountNumber)) return false;
  return nubanCheckDigit(bankCode, accountNumber.slice(0, 9)) === Number(accountNumber[9]);
}

/** Narrows a list of bank codes to those the account number could belong to. Expect about one in ten to match by chance. */
export function possibleBankCodes(accountNumber: string, bankCodes: string[]) {
  return bankCodes.filter((code) => isValidNuban(accountNumber, code));
}
