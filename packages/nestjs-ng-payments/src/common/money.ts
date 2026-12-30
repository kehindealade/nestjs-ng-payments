/** Converts a naira amount such as `"5,600.50"` or `5600.5` to integer kobo without floating point maths. */
export function toKobo(naira: string | number) {
  const text = String(naira).replace('₦', '').trim();
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(text)) throw new Error(`Invalid naira amount: ${naira}`);
  const cleaned = text.replace(/,/g, '');
  const [whole, fraction = ''] = cleaned.replace('-', '').split('.');
  const kobo = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(kobo)) throw new Error(`Amount is too large: ${naira}`);
  return cleaned.startsWith('-') ? -kobo : kobo;
}

/** Converts integer kobo to a naira string with two decimals, e.g. `560050` to `"5600.50"`. */
export function toNaira(kobo: number) {
  assertKobo(kobo);
  const absolute = Math.abs(kobo);
  const fraction = String(absolute % 100).padStart(2, '0');
  return `${kobo < 0 ? '-' : ''}${Math.floor(absolute / 100)}.${fraction}`;
}

/** Formats integer kobo for display, e.g. `560050` to `"₦5,600.50"`. */
export function formatNaira(kobo: number) {
  assertKobo(kobo);
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(kobo / 100);
}

/** Throws unless the value is a whole, safe number of kobo. */
export function assertKobo(kobo: number) {
  if (!Number.isSafeInteger(kobo)) throw new Error(`Amount must be whole kobo, got ${kobo}`);
}
