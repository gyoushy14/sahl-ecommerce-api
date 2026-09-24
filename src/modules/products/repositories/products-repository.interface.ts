import { Product } from '../entities/product.entity';
import { CursorPayload } from '../../../common/pagination/cursor-pagination';

export interface ProductListFilters {
  categorySlug?: string;
  search?: string;
  priceMinCents?: number;
  priceMaxCents?: number;
  inStockOnly?: boolean;
  includeInactive?: boolean;
}

export type ProductSort = 'createdAt' | 'price';
export type ProductSortOrder = 'ASC' | 'DESC';

export interface ProductRow extends Product {
  /** Derived from the joined inventory row. */
  inStock: boolean;
  stockQuantity: number;
}

export interface OffsetProductPage {
  rows: ProductRow[];
  total: number;
}

export interface CursorProductPage {
  rows: ProductRow[];
  nextCursor: CursorPayload | null;
  hasMore: boolean;
}

/**
 * Repository boundary for products — centralizes the OLAP-style listing query
 * (joins, filters, keyset/offset pagination) so the controller/service never
 * hand-roll SQL fragments.
 */
export interface ProductsRepository {
  findById(id: string): Promise<Product | null>;
  findBySlug(slug: string): Promise<Product | null>;
  save(product: Partial<Product>): Promise<Product>;
  remove(product: Product): Promise<void>;
  findPage(
    filters: ProductListFilters,
    sort: ProductSort,
    order: ProductSortOrder,
    page: number,
    limit: number,
  ): Promise<OffsetProductPage>;
  findPageCursor(
    filters: ProductListFilters,
    cursor: CursorPayload | null,
    limit: number,
  ): Promise<CursorProductPage>;
}

export const PRODUCTS_REPOSITORY = Symbol('PRODUCTS_REPOSITORY');