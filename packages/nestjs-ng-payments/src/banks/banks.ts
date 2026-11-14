import { isValidNuban } from './nuban';
import { ProviderName } from '../payments.types';

/**
 * A Nigerian bank with each provider's code for it. Matched by hand from both providers' live bank lists:
 * the same code can mean different banks on each provider (Paystack 303 is Lotus Bank, Flutterwave 303 is ChamsMobile).
 * `nubanCode` is the 3-digit CBN code, set only where both providers agree on it.
 */
export interface NigerianBank {
  id: string;
  name: string;
  nubanCode: string | null;
  paystack: string;
  flutterwave: string;
}

const established: Array<[string, string, string]> = [
  ['access', 'Access Bank', '044'],
  ['citibank', 'Citibank Nigeria', '023'],
  ['coronation', 'Coronation Merchant Bank', '559'],
  ['ecobank', 'Ecobank Nigeria', '050'],
  ['fidelity', 'Fidelity Bank', '070'],
  ['first-bank', 'First Bank of Nigeria', '011'],
  ['fcmb', 'First City Monument Bank', '214'],
  ['gtbank', 'Guaranty Trust Bank', '058'],
  ['jaiz', 'Jaiz Bank', '301'],
  ['keystone', 'Keystone Bank', '082'],
  ['polaris', 'Polaris Bank', '076'],
  ['providus', 'Providus Bank', '101'],
  ['rand-merchant', 'Rand Merchant Bank', '502'],
  ['stanbic-ibtc', 'Stanbic IBTC Bank', '221'],
  ['standard-chartered', 'Standard Chartered Bank', '068'],
  ['sterling', 'Sterling Bank', '232'],
  ['suntrust', 'SunTrust Bank', '100'],
  ['union', 'Union Bank of Nigeria', '032'],
  ['uba', 'United Bank for Africa', '033'],
  ['unity', 'Unity Bank', '215'],
  ['wema', 'Wema Bank', '035'],
  ['zenith', 'Zenith Bank', '057'],
];

/** Banks this package can translate between providers. Banks missing here can still be used with a provider's own code. */
export const NIGERIAN_BANKS: NigerianBank[] = [
  ...established.map(([id, name, code]) => ({ id, name, nubanCode: code, paystack: code, flutterwave: code })),
  { id: 'globus', name: 'Globus Bank', nubanCode: null, paystack: '00103', flutterwave: '103' },
  { id: 'lotus', name: 'Lotus Bank', nubanCode: null, paystack: '303', flutterwave: '000029' },
  { id: 'taj', name: 'TAJ Bank', nubanCode: null, paystack: '302', flutterwave: '000026' },
  { id: 'premiumtrust', name: 'PremiumTrust Bank', nubanCode: null, paystack: '105', flutterwave: '000031' },
  { id: 'titan-trust', name: 'Titan Trust Bank', nubanCode: null, paystack: '102', flutterwave: '000025' },
  { id: 'parallex', name: 'Parallex Bank', nubanCode: null, paystack: '104', flutterwave: '000030' },
  { id: 'optimus', name: 'Optimus Bank', nubanCode: null, paystack: '107', flutterwave: '000036' },
  { id: 'signature', name: 'Signature Bank', nubanCode: null, paystack: '106', flutterwave: '000034' },
  { id: 'kuda', name: 'Kuda Bank', nubanCode: null, paystack: '50211', flutterwave: '090267' },
  { id: 'opay', name: 'OPay', nubanCode: null, paystack: '999992', flutterwave: '100004' },
  { id: 'moniepoint', name: 'Moniepoint MFB', nubanCode: null, paystack: '50515', flutterwave: '090405' },
  { id: 'palmpay', name: 'PalmPay', nubanCode: null, paystack: '999991', flutterwave: '100033' },
  { id: 'fairmoney', name: 'FairMoney MFB', nubanCode: null, paystack: '51318', flutterwave: '090551' },
  { id: 'vfd', name: 'VFD Microfinance Bank', nubanCode: null, paystack: '566', flutterwave: '090110' },
  { id: 'sparkle', name: 'Sparkle MFB', nubanCode: null, paystack: '51310', flutterwave: '090325' },
  { id: 'eyowo', name: 'Eyowo MFB', nubanCode: null, paystack: '50126', flutterwave: '090328' },
];

/** The code a provider expects for a bank, e.g. `bankCodeFor('FLUTTERWAVE', 'kuda')` is `'090267'`. */
export function bankCodeFor(provider: ProviderName, bankId: string) {
  const bank = NIGERIAN_BANKS.find((item) => item.id === bankId);
  if (!bank) throw new Error(`Unknown bank ${bankId}; use the provider's own code from listBanks instead`);
  return provider === 'PAYSTACK' ? bank.paystack : bank.flutterwave;
}

/** Banks an account number could belong to, by NUBAN check digit. Only banks with a known CBN code are checked. */
export function possibleBanks(accountNumber: string) {
  return NIGERIAN_BANKS.filter((bank) => bank.nubanCode && isValidNuban(accountNumber, bank.nubanCode));
}
