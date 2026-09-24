import { canTransitionOrder, ORDER_TRANSITIONS } from './order-state-machine';
import { OrderStatus } from '../types';

describe('order state machine', () => {
  it('allows PENDING → PAID and PENDING → CANCELLED', () => {
    expect(canTransitionOrder(OrderStatus.PENDING, OrderStatus.PAID)).toBe(true);
    expect(canTransitionOrder(OrderStatus.PENDING, OrderStatus.CANCELLED)).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransitionOrder(OrderStatus.PENDING, OrderStatus.DELIVERED)).toBe(false);
    expect(canTransitionOrder(OrderStatus.SHIPPED, OrderStatus.CANCELLED)).toBe(false);
    expect(canTransitionOrder(OrderStatus.DELIVERED, OrderStatus.PAID)).toBe(false);
    expect(canTransitionOrder(OrderStatus.CANCELLED, OrderStatus.PENDING)).toBe(false);
  });

  it('follows the happy path PENDING → PAID → CONFIRMED → PROCESSING → SHIPPED → DELIVERED', () => {
    const path = [
      OrderStatus.PENDING,
      OrderStatus.PAID,
      OrderStatus.CONFIRMED,
      OrderStatus.PROCESSING,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransitionOrder(path[i], path[i + 1])).toBe(true);
    }
  });

  it('describes every transition in the table (no orphans/typos)', () => {
    const statuses = Object.values(OrderStatus);
    for (const from of statuses) {
      expect(ORDER_TRANSITIONS[from]).toBeDefined();
    }
  });
});