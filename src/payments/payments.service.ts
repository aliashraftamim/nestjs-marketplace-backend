import {
  BadRequestException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OrderStatus, PaymentStatus } from '@prisma/client';
import Stripe from 'stripe';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { assertTransition } from '../orders/order-state-machine';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersGateway } from '../realtime/orders.gateway';

/**
 * Stripe Checkout + webhook reconciliation.
 *
 * The webhook is the source of truth for "paid", never the browser redirect:
 * a buyer can close the tab after paying, and Stripe will still deliver
 * checkout.session.completed. Handling is idempotent — each event id is
 * recorded in WebhookEvent inside the same transaction that marks the order
 * paid, so Stripe's at-least-once retries cannot double-apply a payment.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly stripe: Stripe | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly gateway: OrdersGateway,
  ) {
    const key = this.config.get<string>('STRIPE_SECRET_KEY');
    this.stripe = key && !key.includes('dummy') ? new Stripe(key) : null;
  }

  async createCheckoutSession(buyer: AuthenticatedUser, orderId: string) {
    if (!this.stripe) {
      throw new ServiceUnavailableException(
        'Stripe is not configured (set a real test-mode STRIPE_SECRET_KEY)',
      );
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: { include: { product: true } } },
    });
    if (!order || order.buyerId !== buyer.id) throw new NotFoundException('Order not found');
    if (order.status !== OrderStatus.PENDING_PAYMENT) {
      throw new BadRequestException(`Order is ${order.status}, not awaiting payment`);
    }

    const session = await this.stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: order.items.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency: order.currency,
          unit_amount: item.unitPriceCents,
          product_data: { name: item.product.title },
        },
      })),
      metadata: { orderId: order.id },
      success_url: this.config.get<string>('STRIPE_SUCCESS_URL', 'http://localhost:3000/success'),
      cancel_url: this.config.get<string>('STRIPE_CANCEL_URL', 'http://localhost:3000/cancel'),
    });

    await this.prisma.$transaction([
      this.prisma.order.update({
        where: { id: order.id },
        data: { stripeSessionId: session.id },
      }),
      this.prisma.payment.upsert({
        where: { orderId: order.id },
        create: { orderId: order.id, amountCents: order.totalCents, currency: order.currency },
        update: { status: PaymentStatus.PENDING },
      }),
    ]);

    return { checkoutUrl: session.url, sessionId: session.id };
  }

  async handleWebhook(rawBody: Buffer, signature: string | undefined) {
    if (!this.stripe) throw new ServiceUnavailableException('Stripe is not configured');
    const webhookSecret = this.config.get<string>('STRIPE_WEBHOOK_SECRET', '');
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature ?? '', webhookSecret);
    } catch (err) {
      this.logger.warn(`Rejected webhook: ${(err as Error).message}`);
      throw new BadRequestException('Invalid webhook signature');
    }

    if (event.type !== 'checkout.session.completed') {
      return { received: true, ignored: event.type };
    }

    const session = event.data.object as Stripe.Checkout.Session;
    const orderId = session.metadata?.orderId;
    if (!orderId) return { received: true, ignored: 'missing orderId metadata' };

    try {
      await this.prisma.$transaction(async (tx) => {
        // Idempotency gate: a retried delivery violates the unique
        // constraint and aborts the whole transaction.
        await tx.webhookEvent.create({
          data: { stripeEventId: event.id, type: event.type },
        });
        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');
        assertTransition(order.status, OrderStatus.PAID);
        await tx.order.update({
          where: { id: orderId },
          data: { status: OrderStatus.PAID },
        });
        await tx.payment.update({
          where: { orderId },
          data: { status: PaymentStatus.SUCCEEDED, stripeEventId: event.id },
        });
      });
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code === 'P2002') {
        this.logger.log(`Duplicate webhook ${event.id} ignored`);
        return { received: true, duplicate: true };
      }
      throw err;
    }

    this.gateway.emitOrderStatus(orderId, OrderStatus.PAID);
    return { received: true };
  }
}
