import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { assertTransition, canTransition, isTerminal } from './order-state-machine';

describe('order state machine', () => {
  it('allows the happy path', () => {
    const path = [
      OrderStatus.PENDING_PAYMENT,
      OrderStatus.PAID,
      OrderStatus.CONFIRMED,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i], path[i + 1])).toBe(true);
    }
  });

  it('allows cancellation before shipping', () => {
    expect(canTransition(OrderStatus.PENDING_PAYMENT, OrderStatus.CANCELLED)).toBe(true);
    expect(canTransition(OrderStatus.PAID, OrderStatus.CANCELLED)).toBe(true);
    expect(canTransition(OrderStatus.CONFIRMED, OrderStatus.CANCELLED)).toBe(true);
  });

  it('rejects skipping payment', () => {
    expect(canTransition(OrderStatus.PENDING_PAYMENT, OrderStatus.DELIVERED)).toBe(false);
    expect(() => assertTransition(OrderStatus.PENDING_PAYMENT, OrderStatus.SHIPPED)).toThrow(
      BadRequestException,
    );
  });

  it('rejects cancelling after shipping', () => {
    expect(canTransition(OrderStatus.SHIPPED, OrderStatus.CANCELLED)).toBe(false);
  });

  it('treats delivered/cancelled/refunded as terminal', () => {
    for (const status of [OrderStatus.DELIVERED, OrderStatus.CANCELLED, OrderStatus.REFUNDED]) {
      expect(isTerminal(status)).toBe(true);
      expect(canTransition(status, OrderStatus.PAID)).toBe(false);
    }
  });
});
