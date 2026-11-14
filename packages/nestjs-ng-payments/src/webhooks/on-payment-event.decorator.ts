import { SetMetadata } from '@nestjs/common';
import { PaymentEventType } from './payment-event';

export const PAYMENT_EVENT_HANDLER = Symbol('PAYMENT_EVENT_HANDLER');

/** Marks a provider method to receive verified webhook events of these types, or `'*'` for all. */
export const OnPaymentEvent = (...types: Array<PaymentEventType | '*'>) => SetMetadata(PAYMENT_EVENT_HANDLER, types);
