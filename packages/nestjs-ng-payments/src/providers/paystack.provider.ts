import { request } from '../http';
import {
  Bank, InitializedPayment, InitializePaymentInput, Payment, PaymentProvider, PaymentStatus, ResolvedAccount,
} from '../types';

interface PaystackTransaction {
  id: number;
  status: string;
  reference: string;
  amount: number;
  currency: string;
  paid_at: string | null;
  channel: string | null;
  customer: { email: string | null } | null;
  authorization: {
    authorization_code?: string;
    reusable?: boolean;
    last4?: string;
    brand?: string;
    exp_month?: string;
    exp_year?: string;
  } | null;
}

const statuses: Record<string, PaymentStatus> = {
  success: 'SUCCEEDED',
  failed: 'FAILED',
  abandoned: 'ABANDONED',
  reversed: 'REVERSED',
};

/** Paystack API client. Paystack already works in kobo. */
export class PaystackProvider implements PaymentProvider {
  readonly name = 'PAYSTACK' as const;

  constructor(
    private readonly secretKey: string,
    private readonly timeoutMs: number,
  ) {}

  async initializePayment(input: InitializePaymentInput & { reference: string; currency: string }) {
    const data = await this.call<{ authorization_url: string; reference: string }>('POST', '/transaction/initialize', {
      email: input.email, amount: input.amount, currency: input.currency, reference: input.reference,
      callback_url: input.callbackUrl, metadata: input.metadata,
    });
    return { provider: this.name, reference: data.reference, checkoutUrl: data.authorization_url } satisfies InitializedPayment;
  }

  async verifyPayment(reference: string) {
    const data = await this.call<PaystackTransaction>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    const card = data.authorization;
    return {
      provider: this.name,
      reference: data.reference,
      providerReference: String(data.id),
      status: statuses[data.status] ?? 'PENDING',
      amount: data.amount,
      currency: data.currency,
      paidAt: data.paid_at ? new Date(data.paid_at) : null,
      channel: data.channel,
      customerEmail: data.customer?.email ?? null,
      authorization: card?.reusable && card.authorization_code
        ? {
          code: card.authorization_code, last4: card.last4 ?? null, brand: card.brand ?? null,
          expiry: card.exp_month && card.exp_year ? `${card.exp_month}/${card.exp_year}` : null,
        }
        : null,
      raw: data,
    } satisfies Payment;
  }

  async listBanks() {
    const data = await this.call<Array<{ name: string; code: string; active: boolean }>>(
      'GET', '/bank?country=nigeria&perPage=1000',
    );
    return data.filter((bank) => bank.active).map((bank) => ({ name: bank.name, code: bank.code }) satisfies Bank);
  }

  async resolveAccount(accountNumber: string, bankCode: string) {
    const query = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
    const data = await this.call<{ account_number: string; account_name: string }>('GET', `/bank/resolve?${query}`);
    return { accountNumber: data.account_number, accountName: data.account_name, bankCode } satisfies ResolvedAccount;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    const response = await request<{ data: T }>({
      provider: this.name, url: `https://api.paystack.co${path}`, secretKey: this.secretKey,
      method, body, timeoutMs: this.timeoutMs,
    });
    return response.data;
  }
}
