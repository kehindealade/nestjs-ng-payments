import { PaymentsError, PaymentsErrorCode } from '../common/errors';
import { ChargeAuthorizationInput, InitializePaymentInput, Payment, PaymentStatus, ProviderName, Refund, TransactionQuery, Transfer, TransferInput } from '../payments.types';
import { PaymentProvider } from '../providers/payment-provider';

type FailingOperation = 'chargeAuthorization' | 'refund' | 'transfer';

/** In-memory provider for tests: no network, no keys. Drive outcomes with completePayment and failNext. */
export class FakePaymentProvider implements PaymentProvider {
  readonly payments = new Map<string, Payment>();
  readonly transfers = new Map<string, Transfer>();
  readonly refunds: Refund[] = [];
  transferCalls = 0;
  private failure: { operation: FailingOperation; code: PaymentsErrorCode; applied: boolean } | null = null;

  constructor(readonly name: ProviderName = 'PAYSTACK') {}

  /**
   * Makes the next call to `operation` fail with `code`. With `applied: true` the call still takes effect,
   * like a timeout after the provider already acted.
   */
  failNext(operation: FailingOperation, code: PaymentsErrorCode, options: { applied?: boolean } = {}) {
    this.failure = { operation, code, applied: options.applied ?? false };
  }

  /** Finishes a started payment, as if the customer completed checkout. */
  completePayment(reference: string, status: PaymentStatus = 'SUCCEEDED') {
    const payment = this.payments.get(reference);
    if (!payment) throw new Error(`No fake payment with reference ${reference}`);
    payment.status = status;
    payment.paidAt = status === 'SUCCEEDED' ? new Date() : null;
    payment.authorization = status === 'SUCCEEDED'
      ? { code: `AUTH_FAKE_${reference}`, last4: '4081', brand: 'visa', expiry: '12/2030' }
      : null;
    return payment;
  }

  async initializePayment(input: InitializePaymentInput & { reference: string; currency: string }) {
    this.payments.set(input.reference, this.payment(input.reference, input.amount, input.currency, 'PENDING', input.email));
    return { provider: this.name, reference: input.reference, checkoutUrl: `https://fake.payments.test/pay/${input.reference}` };
  }

  async verifyPayment(reference: string) {
    const payment = this.payments.get(reference);
    if (!payment) throw new PaymentsError('NOT_FOUND', this.name, 'Transaction reference not found');
    return payment;
  }

  async chargeAuthorization(input: ChargeAuthorizationInput & { reference: string; currency: string }) {
    return this.run('chargeAuthorization', () => {
      const payment = this.payment(input.reference, input.amount, input.currency, 'SUCCEEDED', input.email);
      this.payments.set(input.reference, payment);
      return payment;
    });
  }

  async refund(reference: string, amount?: number) {
    const payment = await this.verifyPayment(reference);
    const refunded = this.refunds.filter((item) => item.transactionReference === reference)
      .reduce((total, item) => total + item.amount, 0);
    const value = amount ?? payment.amount - refunded;
    if (value <= 0 || refunded + value > payment.amount) {
      throw new PaymentsError('REQUEST_REJECTED', this.name, 'Refund amount exceeds transaction amount');
    }
    return this.run('refund', () => {
      const refund: Refund = {
        provider: this.name, id: `refund_${this.refunds.length + 1}`, transactionReference: reference,
        amount: value, currency: payment.currency, status: 'PENDING', expectedAt: null, raw: null,
      };
      this.refunds.push(refund);
      return refund;
    });
  }

  async *transactions(query: TransactionQuery) {
    for (const payment of this.payments.values()) {
      if (query.from && payment.paidAt && payment.paidAt < query.from) continue;
      if (query.to && payment.paidAt && payment.paidAt > query.to) continue;
      yield payment;
    }
  }

  async transfer(input: TransferInput & { currency: string }) {
    this.transferCalls++;
    if (this.transfers.has(input.reference)) {
      throw new PaymentsError('REQUEST_REJECTED', this.name, 'Transfer reference already exists');
    }
    return this.run('transfer', () => {
      const transfer: Transfer = {
        provider: this.name, reference: input.reference, providerReference: `trf_${this.transfers.size + 1}`,
        status: 'SUCCEEDED', amount: input.amount, currency: input.currency, raw: null,
      };
      this.transfers.set(input.reference, transfer);
      return transfer;
    });
  }

  async findTransfer(reference: string) {
    return this.transfers.get(reference) ?? null;
  }

  async listBanks() {
    return [
      { name: 'Access Bank', code: '044' },
      { name: 'Guaranty Trust Bank', code: '058' },
      { name: 'Kuda Bank', code: '50211' },
    ];
  }

  async resolveAccount(accountNumber: string, bankCode: string) {
    if (accountNumber === '0000000000') throw new PaymentsError('REQUEST_REJECTED', this.name, 'Could not resolve account');
    return { accountNumber, accountName: 'Test Account', bankCode };
  }

  private payment(reference: string, amount: number, currency: string, status: PaymentStatus, email: string): Payment {
    return {
      provider: this.name, reference, providerReference: `fake_${reference}`, status, amount, currency,
      paidAt: status === 'SUCCEEDED' ? new Date() : null, channel: 'card', customerEmail: email,
      authorization: null, raw: null,
    };
  }

  private run<T>(operation: FailingOperation, action: () => T): T {
    const failure = this.failure;
    if (failure?.operation !== operation) return action();
    this.failure = null;
    if (failure.applied) action();
    throw new PaymentsError(failure.code, this.name, `Simulated ${failure.code}`);
  }
}
