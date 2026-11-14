import { request } from '../http';
import { toKobo, toNaira } from '../money';
import {
  Bank, InitializedPayment, InitializePaymentInput, Payment, PaymentProvider, PaymentStatus, ResolvedAccount,
} from '../types';

interface FlutterwaveTransaction {
  id: number;
  tx_ref: string;
  status: string;
  amount: number;
  currency: string;
  created_at: string;
  payment_type: string | null;
  customer: { email: string | null } | null;
  card?: { token?: string; last_4digits?: string; type?: string; expiry?: string } | null;
}

const statuses: Record<string, PaymentStatus> = {
  successful: 'SUCCEEDED',
  failed: 'FAILED',
  pending: 'PENDING',
};

/** Flutterwave v3 API client. Flutterwave works in naira, so amounts are converted to and from kobo here. */
export class FlutterwaveProvider implements PaymentProvider {
  readonly name = 'FLUTTERWAVE' as const;

  constructor(
    private readonly secretKey: string,
    private readonly timeoutMs: number,
  ) {}

  async initializePayment(input: InitializePaymentInput & { reference: string; currency: string }) {
    if (!input.callbackUrl) throw new Error('Flutterwave needs a callbackUrl to send the customer back to');
    const data = await this.call<{ link: string }>('POST', '/payments', {
      tx_ref: input.reference, amount: toNaira(input.amount), currency: input.currency,
      redirect_url: input.callbackUrl, customer: { email: input.email }, meta: input.metadata,
    });
    return { provider: this.name, reference: input.reference, checkoutUrl: data.link } satisfies InitializedPayment;
  }

  async verifyPayment(reference: string) {
    const query = new URLSearchParams({ tx_ref: reference });
    const data = await this.call<FlutterwaveTransaction>('GET', `/transactions/verify_by_reference?${query}`);
    const status = statuses[data.status] ?? 'PENDING';
    return {
      provider: this.name,
      reference: data.tx_ref,
      providerReference: String(data.id),
      status,
      amount: toKobo(data.amount),
      currency: data.currency,
      paidAt: status === 'SUCCEEDED' ? new Date(data.created_at) : null,
      channel: data.payment_type,
      customerEmail: data.customer?.email ?? null,
      authorization: data.card?.token
        ? {
          code: data.card.token, last4: data.card.last_4digits ?? null,
          brand: data.card.type ?? null, expiry: data.card.expiry ?? null,
        }
        : null,
      raw: data,
    } satisfies Payment;
  }

  async listBanks() {
    const data = await this.call<Array<{ name: string; code: string }>>('GET', '/banks/NG');
    return data.map((bank) => ({ name: bank.name, code: bank.code }) satisfies Bank);
  }

  async resolveAccount(accountNumber: string, bankCode: string) {
    const data = await this.call<{ account_number: string; account_name: string }>('POST', '/accounts/resolve', {
      account_number: accountNumber, account_bank: bankCode,
    });
    return { accountNumber: data.account_number, accountName: data.account_name, bankCode } satisfies ResolvedAccount;
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    const response = await request<{ data: T }>({
      provider: this.name, url: `https://api.flutterwave.com/v3${path}`, secretKey: this.secretKey,
      method, body, timeoutMs: this.timeoutMs,
    });
    return response.data;
  }
}
