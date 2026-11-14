import { ProviderName } from '@kehindealade/nestjs-ng-payments';

export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'REFUNDED';

export interface Order {
  id: string;
  email: string;
  amount: number;
  provider: ProviderName;
  reference: string;
  status: OrderStatus;
  paidAt: Date | null;
}
