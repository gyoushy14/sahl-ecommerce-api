import { toDecimal } from '../../../common/utils/money';
import { Product } from '../entities/product.entity';
import { ProductRow } from '../repositories/products-repository.interface';

export interface ProductResponse {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  /** Decimal string for API consumers: "19.99". Stored internally as cents. */
  price: string;
  currency: string;
  category: { id: string; name: string; slug: string } | null;
  isActive: boolean;
  inStock: boolean;
  stockQuantity: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Maps a product entity (optionally joined with inventory) into a stable,
 * versioned public shape. The DB entity is never returned raw to clients —
 * that couples consumers to our storage internals (column names, cent integer
 * representation, relation shapes).
 */
export function toProductResponse(product: Product | ProductRow): ProductResponse {
  const row = product as Partial<ProductRow>;
  // Query paths populate row.stockQuantity; entity paths load product.inventory.
  // `??` (not `||`) keeps a legit 0 stock.
  const stockQuantity = row.stockQuantity ?? product.inventory?.quantity ?? 0;
  const inStock = row.inStock ?? stockQuantity > 0;
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description ?? null,
    price: toDecimal(product.priceCents),
    currency: product.currency,
    category: product.category
      ? { id: product.category.id, name: product.category.name, slug: product.category.slug }
      : null,
    isActive: product.isActive,
    inStock,
    stockQuantity,
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString(),
  };
}