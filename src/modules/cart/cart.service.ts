import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { toDecimal } from '../../common/utils/money';
import { Inventory } from '../products/entities/inventory.entity';
import { Product } from '../products/entities/product.entity';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { AddCartItemDto } from './dto/cart-item.dto';

export interface CartResponse {
  id: string;
  items: Array<{
    id: string;
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
    inStock: boolean;
  }>;
  subtotal: string;
  /** Number of distinct lines (not total items) */
  itemCount: number;
}

@Injectable()
export class CartService {
  constructor(
    @InjectRepository(Cart) private readonly carts: Repository<Cart>,
    @InjectRepository(CartItem) private readonly cartItems: Repository<CartItem>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
    @InjectRepository(Inventory) private readonly inventory: Repository<Inventory>,
  ) {}

  async getCart(userId: string): Promise<CartResponse> {
    const cart = await this.findOrCreateCart(userId);
    const items = await this.cartItems.find({
      where: { cartId: cart.id },
      relations: { product: true, cart: false },
      order: { createdAt: 'ASC' },
    });
    return this.toResponse(items);
  }

  async addItem(userId: string, dto: AddCartItemDto): Promise<CartResponse> {
    const cart = await this.findOrCreateCart(userId);

    // Server-side authoritative pricing: snapshot the CURRENT product price.
    const product = await this.products.findOne({ where: { id: dto.productId, isActive: true } });
    if (!product) throw new NotFoundException('Product not found or unavailable');

    const existing = await this.cartItems.findOne({ where: { cartId: cart.id, productId: dto.productId } });
    const requested = (existing?.quantity ?? 0) + dto.quantity;
    await this.assertStock(dto.productId, requested);

    if (existing) {
      existing.quantity = requested;
      existing.unitPriceCents = product.priceCents; // re-snapshot
      await this.cartItems.save(existing);
    } else {
      await this.cartItems.save(
        this.cartItems.create({
          cartId: cart.id,
          productId: product.id,
          quantity: dto.quantity,
          unitPriceCents: product.priceCents,
        }),
      );
    }

    return this.getCart(userId);
  }

  async updateItem(
    userId: string,
    itemId: string,
    quantity: number,
  ): Promise<CartResponse> {
    const cart = await this.findOrCreateCart(userId);
    const item = await this.cartItems.findOne({ where: { id: itemId, cartId: cart.id } });
    if (!item) throw new NotFoundException('Cart item not found');

    await this.assertStock(item.productId, quantity);
    item.quantity = quantity;
    await this.cartItems.save(item);
    return this.getCart(userId);
  }

  async removeItem(userId: string, itemId: string): Promise<CartResponse> {
    const cart = await this.findOrCreateCart(userId);
    const item = await this.cartItems.findOne({ where: { id: itemId, cartId: cart.id } });
    if (!item) throw new NotFoundException('Cart item not found');
    await this.cartItems.remove(item);
    return this.getCart(userId);
  }

  async clearCart(userId: string): Promise<CartResponse> {
    const cart = await this.findOrCreateCart(userId);
    await this.cartItems.delete({ cartId: cart.id });
    return this.getCart(userId);
  }

  // ── internals ────────────────────────────────────────────────────────────

  /**
   * Lazy cart creation. The unique index on carts.user_id makes concurrent
   * first-access safe: one insert wins, the loser catches 23505 and re-reads.
   */
  private async findOrCreateCart(userId: string): Promise<Cart> {
    const existing = await this.carts.findOne({ where: { userId } });
    if (existing) return existing;
    try {
      return await this.carts.save(this.carts.create({ userId }));
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const winner = await this.carts.findOne({ where: { userId } });
        if (winner) return winner;
      }
      throw err;
    }
  }

  private async assertStock(productId: string, quantity: number): Promise<void> {
    const inv = await this.inventory.findOne({ where: { productId } });
    if (!inv || inv.quantity < quantity) {
      throw new BadRequestException(
        `Insufficient stock for this product (requested ${quantity}, available ${inv?.quantity ?? 0})`,
      );
    }
  }

  private toResponse(items: CartItem[]): CartResponse {
    const subtotalCents = items.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
    return {
      id: items[0]?.cartId ?? '',
      items: items.map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.product?.name ?? 'unknown',
        quantity: item.quantity,
        unitPrice: toDecimal(item.unitPriceCents),
        lineTotal: toDecimal(item.quantity * item.unitPriceCents),
        inStock: (item.product?.inventory?.quantity ?? 0) >= item.quantity,
      })),
      subtotal: toDecimal(subtotalCents),
      itemCount: items.length,
    };
  }
}