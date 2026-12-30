import { PaymentProvider } from './payment-provider';
import { PaymentsError } from '../common/errors';
import { request } from '../common/http';
import {
  Bank, ChargeAuthorizationInput, InitializedPayment, InitializePaymentInput, Payment, PaymentStatus,
  Refund, RefundStatus, ResolvedAccount, TransactionQuery, Transfer, TransferInput, TransferStatus,
} from '../payments.types';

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

interface PaystackRefund {
  id: number;
  amount: number;
  currency: string;
  status: string;
  expected_at: string | null;
  transaction: { reference: string };
}

const statuses: Record<string, PaymentStatus> = {
  success: 'SUCCEEDED',
  failed: 'FAILED',
  abandoned: 'ABANDONED',
  reversed: 'REVERSED',
};

interface PaystackTransfer {
  id: number;
  reference: string;
  status: string;
  amount: number;
  currency: string;
}

const transferStatuses: Record<string, TransferStatus> = {
  success: 'SUCCEEDED',
  failed: 'FAILED',
  reversed: 'REVERSED',
  abandoned: 'FAILED',
  rejected: 'FAILED',
  blocked: 'FAILED',
};

const refundStatuses: Record<string, RefundStatus> = {
  processed: 'PROCESSED',
  failed: 'FAILED',
};

/** Paystack API client. Paystack already works in kobo. */
export class PaystackProvider implements PaymentProvider {
  readonly name = 'PAYSTACK' as const;

  readonly #secretKey: string;

  constructor(secretKey: string, private readonly timeoutMs: number) {
    this.#secretKey = secretKey;
  }

  async initializePayment(input: InitializePaymentInput & { reference: string; currency: string }) {
    const data = await this.call<{ authorization_url: string; reference: string }>('POST', '/transaction/initialize', {
      email: input.email, amount: input.amount, currency: input.currency, reference: input.reference,
      callback_url: input.callbackUrl, metadata: input.metadata,
    });
    return { provider: this.name, reference: data.reference, checkoutUrl: data.authorization_url } satisfies InitializedPayment;
  }

  async verifyPayment(reference: string) {
    const data = await this.call<PaystackTransaction>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    return this.toPayment(data);
  }

  async chargeAuthorization(input: ChargeAuthorizationInput & { reference: string; currency: string }) {
    const data = await this.call<PaystackTransaction>('POST', '/transaction/charge_authorization', {
      authorization_code: input.authorizationCode, email: input.email, amount: input.amount,
      currency: input.currency, reference: input.reference,
    });
    return this.toPayment(data);
  }

  async refund(reference: string, amount?: number) {
    const data = await this.call<PaystackRefund>('POST', '/refund', { transaction: reference, amount });
    return {
      provider: this.name,
      id: String(data.id),
      transactionReference: data.transaction.reference,
      amount: data.amount,
      currency: data.currency,
      status: refundStatuses[data.status] ?? 'PENDING',
      expectedAt: data.expected_at ? new Date(data.expected_at) : null,
      raw: data,
    } satisfies Refund;
  }

  async *transactions(query: TransactionQuery) {
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({ perPage: '100', page: String(page) });
      if (query.from) params.set('from', query.from.toISOString());
      if (query.to) params.set('to', query.to.toISOString());
      const response = await this.raw<PaystackTransaction[], { pageCount: number }>('GET', `/transaction?${params}`);
      for (const transaction of response.data) yield this.toPayment(transaction);
      if (page >= response.meta.pageCount || !response.data.length) return;
    }
  }

  async transfer(input: TransferInput & { currency: string }) {
    const recipient = await this.call<{ recipient_code: string }>('POST', '/transferrecipient', {
      type: 'nuban', name: input.accountName ?? input.accountNumber, account_number: input.accountNumber,
      bank_code: input.bankCode, currency: input.currency,
    });
    const data = await this.call<PaystackTransfer>('POST', '/transfer', {
      source: 'balance', amount: input.amount, recipient: recipient.recipient_code,
      reference: input.reference, reason: input.reason, currency: input.currency,
    });
    return this.toTransfer(data);
  }

  async findTransfer(reference: string) {
    try {
      return this.toTransfer(await this.call<PaystackTransfer>('GET', `/transfer/verify/${encodeURIComponent(reference)}`));
    } catch (error) {
      if (error instanceof PaymentsError && error.code === 'NOT_FOUND') return null;
      throw error;
    }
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

  private toTransfer(data: PaystackTransfer) {
    return {
      provider: this.name,
      reference: data.reference,
      providerReference: String(data.id),
      status: transferStatuses[data.status] ?? 'PENDING',
      amount: data.amount,
      currency: data.currency,
      raw: data,
    } satisfies Transfer;
  }

  private toPayment(data: PaystackTransaction) {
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

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    return (await this.raw<T, unknown>(method, path, body)).data;
  }

  private raw<T, M>(method: 'GET' | 'POST', path: string, body?: unknown) {
    return request<{ data: T; meta: M }>({
      provider: this.name, url: `https://api.paystack.co${path}`, secretKey: this.#secretKey,
      method, body, timeoutMs: this.timeoutMs,
    });
  }
}
