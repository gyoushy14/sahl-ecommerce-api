import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { OrderStatus, PaymentStatus, Role } from '../../common/types';
import { canTransitionOrder } from '../../common/types/order-state-machine';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CartItem } from '../cart/entities/cart-item.entity';
import { Cart } from '../cart/entities/cart.entity';
import { Address } from './entities/address.entity';
import { Inventory } from '../products/entities/inventory.entity';
import { OrderItem } from './entities/order-item.entity';
import { Order } from './entities/order.entity';
import { Payment } from '../payments/entities/payment.entity';
import { PAYMENT_GATEWAY } from '../payments/gateway/payment-gateway.token';
import { PaymentGateway } from '../payments/gateway/payment-gateway.interface';
import { Product } from '../products/entities/product.entity';

/** Flat-rate tax applied to the subtotal (demo value, configurable in real setups). */
export const TAX_RATE_PERCENT = 8;
export const SHIPPING_FLAT_CENTS = 499;

interface OrderDraftLine {
  productId: string;
  productName: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

/**
 * Order domain service.
 *
 * Order creation is THE atomic business operation:
 *
 *   validate cart
 *     ↓
 *   lock inventory rows (sorted → consistent order)
 *     ↓
 *   re-validate stock under lock
 *     ↓
 *   snapshot authoritative product prices
 *     ↓
 *   create order (pending) + order items
 *     ↓
 *   decrement stock
 *     ↓
 *   clear cart
 *     ↓
 *   COMMIT  (any failure → ROLLBACK)
 *
 * Deadlock handling:
 *  - Inventory rows are locked FOR UPDATE in deterministic order (sorted
 *    product id), so concurrent checkouts never lock rows in opposite orders.
 *  - Bounded retry (3 attempts) covers the rare remaining 40P01/40001
 *    serialization collisions. Never retried endlessly.
 *
 * External calls (payment/refund gateways) happen ONLY outside the DB
 * transaction — never hold a DB transaction open across a network call.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger('OrdersService');

  constructor(
    @InjectRepository(Cart) private readonly carts: Repository<Cart>,
    @InjectRepository(CartItem) private readonly cartItems: Repository<CartItem>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Inventory) private readonly inventory: Repository<Inventory>,
    @InjectRepository(Address) private readonly addresses: Repository<Address>,
    @Inject(PAYMENT_GATEWAY) private readonly paymentGateway: PaymentGateway,
    private readonly dataSource: DataSource,
  ) {}

  async createOrder(user: AuthenticatedUser, dto: { addressId?: string }): Promise<Order> {
    let shippingAddressId: string | null = null;
    if (dto.addressId) {
      const address = await this.addresses.findOne({ where: { id: dto.addressId, userId: user.sub } });
      if (!address) throw new BadRequestException('Shipping address not found for this user');
      shippingAddressId = address.id;
    }

    const cart = await this.carts.findOne({ where: { userId: user.sub }, relations: { items: true } });
    const cartItems = cart?.items ?? [];
    if (cartItems.length === 0) {
      throw new BadRequestException('Cart is empty — add items before placing an order');
    }

    return this.withDeadlockRetry(() =>
      this.dataSource.transaction(async (manager) => {
        const draftLines = await this.lockAndBuildLines(manager, cartItems);
        const subtotalCents = draftLines.reduce((sum, line) => sum + line.lineTotalCents, 0);
        const taxCents = Math.round((subtotalCents * TAX_RATE_PERCENT) / 100);
        const totalCents = subtotalCents + taxCents + SHIPPING_FLAT_CENTS;

        const order = await manager.save(
          manager.create(Order, {
            userId: user.sub,
            status: OrderStatus.PENDING,
            subtotalCents,
            taxCents,
            shippingCents: SHIPPING_FLAT_CENTS,
            totalCents,
            currency: 'USD',
            shippingAddressId,
            placedAt: new Date(),
          }),
        );

        await manager.save(
          draftLines.map((line) =>
            manager.create(OrderItem, {
              orderId: order.id,
              productId: line.productId,
              productName: line.productName,
              unitPriceCents: line.unitPriceCents,
              quantity: line.quantity,
              lineTotalCents: line.lineTotalCents,
            }),
          ),
        );

        // Clear the cart inside the same transaction.
        if (cart) {
          await manager.delete(CartItem, { cartId: cart.id });
        }
        // Reload the full aggregate so the POST response carries the items.
        return (await manager.findOne(Order, {
          where: { id: order.id },
          relations: { items: true, payment: true },
        }))!;
      }),
    );
  }

  async listForUser(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ items: Order[]; total: number }> {
    const [items, total] = await this.orders.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC' },
      relations: { payment: true },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  /**
   * Loads the full order aggregate (items + products + address + payment)
   * WITHOUT an N+1: TypeORM executes ONE query for the order, then ONE
   * `WHERE order_id = $1` for every item (the product relation is a single
   * LEFT JOIN inside that query) — never one query per line.
   */
  async getForUser(userId: string, orderId: string, role: Role): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id: orderId },
      relations: { items: { product: true }, shippingAddress: true, payment: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    const isStaff = role === Role.ADMIN || role === Role.MANAGER;
    if (order.userId !== userId && !isStaff) {
      throw new ForbiddenException('You can only access your own orders');
    }
    return order;
  }

  /**
   * Cancel an order.
   *  - PENDING orders: owner or staff.
   *  - PAID/CONFIRMED orders: staff only (triggers a refund via the gateway
   *    AFTER the DB transaction commits — the DB transaction is never held
   *    open across an external call).
   */
  async cancel(user: AuthenticatedUser, orderId: string): Promise<Order> {
    const order = await this.orders.findOne({
      where: { id: orderId },
      relations: { items: true, payment: true },
    });
    if (!order) throw new NotFoundException('Order not found');

    const isStaff = user.role === Role.ADMIN || user.role === Role.MANAGER;
    if (order.userId !== user.sub && !isStaff) {
      throw new ForbiddenException('You can only cancel your own orders');
    }

    const target = OrderStatus.CANCELLED;
    if (!canTransitionOrder(order.status, target)) {
      throw new BadRequestException(`Cannot cancel an order in status "${order.status}"`);
    }
    if ([OrderStatus.PAID, OrderStatus.CONFIRMED].includes(order.status) && !isStaff) {
      throw new ForbiddenException('Only staff can cancel a paid order (refund flow)');
    }

    const hadSuccessfulPayment = order.payment?.status === PaymentStatus.SUCCEEDED;

    // ── DB work in ONE transaction ────────────────────────────────────────
    await this.dataSource.transaction(async (manager) => {
      await manager.update(Order, { id: order.id }, { status: target, cancelledAt: new Date() });
      // Restore stock for each line (the decrement happened at order time).
      for (const item of order.items ?? []) {
        if (!item.productId) continue;
        await manager.increment(Inventory, { productId: item.productId }, 'quantity', item.quantity);
      }
    });

    // ── Refund AFTER commit: external call never inside the DB transaction ─
    if (hadSuccessfulPayment && order.payment?.providerPaymentId) {
      const result = await this.paymentGateway.refundPayment(order.payment.providerPaymentId);
      if (result.status !== 'refunded') {
        this.logger.warn(`Refund failed for payment ${order.payment.id}; order already cancelled`);
      }
      // Short, dedicated transaction for the payment status update.
      await this.dataSource.transaction(async (manager) => {
        await manager.update(
          Payment,
          { id: order.payment!.id },
          { status: PaymentStatus.REFUNDED, updatedAt: new Date() },
        );
      });
    }

    return this.getForUser(user.sub, order.id, user.role);
  }

  /** Admin-only: transitional status updates through the state machine. */
  async changeStatus(orderId: string, to: OrderStatus): Promise<Order> {
    const order = await this.orders.findOne({ where: { id: orderId }, relations: { payment: true } });
    if (!order) throw new NotFoundException('Order not found');
    if (!canTransitionOrder(order.status, to)) {
      throw new BadRequestException(`Invalid transition: ${order.status} → ${to}`);
    }
    await this.orders.update({ id: order.id }, { status: to });
    return this.getForUser(order.userId, order.id, Role.ADMIN);
  }

  /** Admin listing with filters + pagination. */
  async findForAdmin(page: number, limit: number, status?: OrderStatus): Promise<{ items: Order[]; total: number }> {
    const [items, total] = await this.orders.findAndCount({
      where: status ? { status } : {},
      order: { createdAt: 'DESC' },
      relations: { payment: true, user: true },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total };
  }

  // ── internals ────────────────────────────────────────────────────────────

  /**
   * Lock inventory rows FOR UPDATE in deterministic order, re-validate stock
   * while holding the locks, then build order lines from AUTHORITATIVE product
   * prices (never from the client, never from a stale cart snapshot).
   */
  private async lockAndBuildLines(
    manager: EntityManager,
    cartItems: CartItem[],
  ): Promise<OrderDraftLine[]> {
    const productIds = [...new Set(cartItems.map((item) => item.productId))].sort();

    // SELECT ... FOR UPDATE — consistent ordering avoids deadlocks.
    const lockedInventory = await manager
      .createQueryBuilder(Inventory, 'inv')
      .setLock('pessimistic_write')
      .where('inv.product_id IN (:...ids)', { ids: productIds })
      .orderBy('inv.product_id', 'ASC')
      .getMany();

    const inventoryByProduct = new Map(lockedInventory.map((inv) => [inv.productId, inv]));
    const products = await manager.find(Product, { where: { id: In(productIds) } });
    const productById = new Map(products.map((product) => [product.id, product]));

    // Aggregate requested quantities across cart lines (dedupe not needed —
    // (cart, product) is unique, but defensive aggregation costs nothing).
    const requested = new Map<string, number>();
    for (const item of cartItems) {
      requested.set(item.productId, (requested.get(item.productId) ?? 0) + item.quantity);
    }

    const lines: OrderDraftLine[] = [];
    for (const productId of productIds) {
      const inv = inventoryByProduct.get(productId);
      const product = productById.get(productId);
      const quantity = requested.get(productId) ?? 0;

      if (!product || !product.isActive) {
        throw new BadRequestException(`Product ${productId} is no longer available`);
      }
      if (!inv || inv.quantity < quantity) {
        throw new BadRequestException(
          `Insufficient stock for "${product?.name}" (requested ${quantity}, available ${inv?.quantity ?? 0})`,
        );
      }

      // Decrement stock under the row lock — the race is closed HERE.
      inv.quantity -= quantity;
      await manager.save(inv);

      lines.push({
        productId,
        productName: product.name,
        unitPriceCents: product.priceCents,
        quantity,
        lineTotalCents: product.priceCents * quantity,
      });
    }
    return lines;
  }

  /**
   * Bounded retry for transient PostgreSQL transaction collisions
   * (40P01 deadlock, 40001 serialization, 55P03 lock-not-available).
   * Short delay + jitter; never an endless retry loop.
   */
  private async withDeadlockRetry<T>(fn: () => Promise<T>): Promise<T> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await fn();
      } catch (err) {
        const code = this.postgresErrorCode(err);
        const retryable = code === '40P01' || code === '40001' || code === '55P03';
        if (!retryable || attempt === maxAttempts) throw err;
        const delay = 25 * attempt + randomInt(0, 40);
        this.logger.warn(
          `Transaction conflict (${code}), retrying order creation (${attempt}/${maxAttempts}) in ${delay}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    /* istanbul ignore next */
    throw new Error('unreachable');
  }

  private postgresErrorCode(err: unknown): string | undefined {
    if (err && typeof err === 'object') {
      const driver = (err as { driverError?: { code?: string } }).driverError;
      if (driver?.code) return driver.code;
      return (err as { code?: string }).code;
    }
    return undefined;
  }
}