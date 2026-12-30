import { PaymentProvider } from './payment-provider';
import { request } from '../common/http';
import { toKobo, toNaira } from '../common/money';
import {
  Bank, ChargeAuthorizationInput, InitializedPayment, InitializePaymentInput, Payment, PaymentStatus,
  Refund, RefundStatus, ResolvedAccount, TransactionQuery, Transfer, TransferInput, TransferStatus,
} from '../payments.types';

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

interface FlutterwaveRefund {
  id: number;
  amount_refunded: number;
  status: string;
  tx_id: number;
}

const statuses: Record<string, PaymentStatus> = {
  successful: 'SUCCEEDED',
  failed: 'FAILED',
  pending: 'PENDING',
};

interface FlutterwaveTransfer {
  id: number;
  reference: string;
  status: string;
  amount: number;
  currency: string;
}

const transferStatuses: Record<string, TransferStatus> = {
  SUCCESSFUL: 'SUCCEEDED',
  FAILED: 'FAILED',
};

const refundStatuses: Record<string, RefundStatus> = {
  completed: 'PROCESSED',
  failed: 'FAILED',
};

/** Flutterwave v3 API client. Flutterwave works in naira, so amounts are converted to and from kobo here. */
export class FlutterwaveProvider implements PaymentProvider {
  readonly name = 'FLUTTERWAVE' as const;

  readonly #secretKey: string;

  constructor(secretKey: string, private readonly timeoutMs: number) {
    this.#secretKey = secretKey;
  }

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
    return this.toPayment(data);
  }

  async chargeAuthorization(input: ChargeAuthorizationInput & { reference: string; currency: string }) {
    if (!input.callbackUrl) throw new Error('Flutterwave needs a callbackUrl for saved card charges');
    const data = await this.call<FlutterwaveTransaction>('POST', '/tokenized-charges', {
      token: input.authorizationCode, email: input.email, amount: toNaira(input.amount),
      currency: input.currency, tx_ref: input.reference, redirect_url: input.callbackUrl,
    });
    return this.toPayment(data);
  }

  async refund(reference: string, amount?: number) {
    const payment = await this.verifyPayment(reference);
    const data = await this.call<FlutterwaveRefund>('POST', `/transactions/${payment.providerReference}/refund`, {
      amount: amount === undefined ? undefined : toNaira(amount),
    });
    return {
      provider: this.name,
      id: String(data.id),
      transactionReference: reference,
      amount: toKobo(data.amount_refunded),
      currency: payment.currency,
      status: refundStatuses[data.status] ?? 'PENDING',
      expectedAt: null,
      raw: data,
    } satisfies Refund;
  }

  async *transactions(query: TransactionQuery) {
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({ page: String(page) });
      if (query.from) params.set('from', query.from.toISOString().slice(0, 10));
      if (query.to) params.set('to', query.to.toISOString().slice(0, 10));
      const response = await request<{ data: FlutterwaveTransaction[]; meta: { page_info: { total_pages: number } } }>({
        provider: this.name, url: `https://api.flutterwave.com/v3/transactions?${params}`, secretKey: this.#secretKey,
        method: 'GET', timeoutMs: this.timeoutMs,
      });
      for (const transaction of response.data) yield this.toPayment(transaction);
      if (page >= response.meta.page_info.total_pages || !response.data.length) return;
    }
  }

  async transfer(input: TransferInput & { currency: string }) {
    const data = await this.call<FlutterwaveTransfer>('POST', '/transfers', {
      account_bank: input.bankCode, account_number: input.accountNumber, amount: toNaira(input.amount),
      narration: input.reason, currency: input.currency, reference: input.reference, debit_currency: input.currency,
    });
    return this.toTransfer(data);
  }

  async findTransfer(reference: string) {
    const data = await this.call<FlutterwaveTransfer[]>('GET', `/transfers?${new URLSearchParams({ reference })}`);
    const match = data.find((transfer) => transfer.reference === reference);
    return match ? this.toTransfer(match) : null;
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

  private toTransfer(data: FlutterwaveTransfer) {
    return {
      provider: this.name,
      reference: data.reference,
      providerReference: String(data.id),
      status: transferStatuses[data.status] ?? 'PENDING',
      amount: toKobo(data.amount),
      currency: data.currency,
      raw: data,
    } satisfies Transfer;
  }

  private toPayment(data: FlutterwaveTransaction) {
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

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    const response = await request<{ data: T }>({
      provider: this.name, url: `https://api.flutterwave.com/v3${path}`, secretKey: this.#secretKey,
      method, body, timeoutMs: this.timeoutMs,
    });
    return response.data;
  }
}
