import { toDecimal } from '../../../common/utils/money';
import { Order } from '../entities/order.entity';

export interface OrderResponse {
  id: string;
  status: string;
  subtotal: string;
  tax: string;
  shipping: string;
  total: string;
  currency: string;
  items: Array<{
    id: string;
    productId: string | null;
    productName: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  paymentStatus: string | null;
  placedAt: string;
  createdAt: string;
}

/** Maps an Order (+ items) to a stable public shape. Prices are decimal strings. */
export function toOrderResponse(order: Order): OrderResponse {
  return {
    id: order.id,
    status: order.status,
    subtotal: toDecimal(order.subtotalCents),
    tax: toDecimal(order.taxCents),
    shipping: toDecimal(order.shippingCents),
    total: toDecimal(order.totalCents),
    currency: order.currency,
    items: (order.items ?? []).map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      unitPrice: toDecimal(item.unitPriceCents),
      lineTotal: toDecimal(item.lineTotalCents),
    })),
    paymentStatus: order.payment?.status ?? null,
    placedAt: order.placedAt.toISOString(),
    createdAt: order.createdAt.toISOString(),
  };
}