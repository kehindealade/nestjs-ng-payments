import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { FakePayments, PaymentsTestingModule, signWebhook } from '@kehindealade/nestjs-ng-payments/testing';
import { OrdersModule } from '../src/orders/orders.module';

describe('shop orders (e2e, fake providers)', () => {
  let app: INestApplication;
  let fakes: FakePayments;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PaymentsTestingModule.forRoot(), OrdersModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    fakes = moduleRef.get(FakePayments);
  });

  afterAll(async () => {
    await app.close();
  });

  const sendWebhook = (body: unknown) => {
    const { rawBody, headers } = signWebhook('PAYSTACK', body);
    return request(app.getHttpServer())
      .post('/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set(headers)
      .send(rawBody.toString());
  };

  it('marks an order paid once the payment is confirmed, then refunds it', async () => {
    const created = await request(app.getHttpServer())
      .post('/orders')
      .send({ email: 'buyer@example.com', amount: 560050 })
      .expect(201);
    expect(created.body).toMatchObject({ status: 'PENDING_PAYMENT', checkoutUrl: expect.stringContaining('fake.payments.test') });
    const { id, reference } = created.body;

    await sendWebhook({ event: 'charge.success', data: { id: 2, reference, amount: 560050 } }).expect(503);
    expect((await request(app.getHttpServer()).get(`/orders/${id}`)).body.status).toBe('PENDING_PAYMENT');

    fakes.paystack.completePayment(reference);
    const delivered = await sendWebhook({ event: 'charge.success', data: { id: 2, reference, amount: 560050 } }).expect(200);
    expect(delivered.body).toEqual({ received: true, duplicate: false });
    const again = await sendWebhook({ event: 'charge.success', data: { id: 2, reference, amount: 560050 } }).expect(200);
    expect(again.body).toEqual({ received: true, duplicate: true });
    expect((await request(app.getHttpServer()).get(`/orders/${id}`)).body.status).toBe('PAID');

    const refunds = await Promise.all([1, 2].map(() => request(app.getHttpServer()).post(`/orders/${id}/refund`)));
    expect(refunds.map((response) => response.status).sort()).toEqual([201, 400]);
    expect(fakes.paystack.refunds).toHaveLength(1);
    const refunded = refunds.find((response) => response.status === 201)!;
    expect(refunded.body.order.status).toBe('REFUNDED');
    expect(refunded.body.refund).toMatchObject({ amount: 560050, status: 'PENDING' });
  });

  it('ignores a payment for the wrong amount and rejects forged webhooks', async () => {
    const created = await request(app.getHttpServer()).post('/orders').send({ email: 'b@example.com', amount: 900000 }).expect(201);
    const payment = fakes.paystack.completePayment(created.body.reference);
    payment.amount = 100;

    await request(app.getHttpServer()).get('/orders/callback').query({ reference: created.body.reference }).expect(200);
    expect((await request(app.getHttpServer()).get(`/orders/${created.body.id}`)).body.status).toBe('PENDING_PAYMENT');

    await request(app.getHttpServer())
      .post('/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('x-paystack-signature', 'forged')
      .send(JSON.stringify({ event: 'charge.success', data: { reference: created.body.reference } }))
      .expect(401);

    await request(app.getHttpServer()).post(`/orders/${created.body.id}/refund`).expect(400);
  });

  it('confirms an order from the redirect by re-verifying with the provider', async () => {
    const created = await request(app.getHttpServer()).post('/orders').send({ email: 'c@example.com', amount: 250000 }).expect(201);
    fakes.paystack.completePayment(created.body.reference);
    const confirmed = await request(app.getHttpServer()).get('/orders/callback').query({ reference: created.body.reference }).expect(200);
    expect(confirmed.body.status).toBe('PAID');
  });
});
