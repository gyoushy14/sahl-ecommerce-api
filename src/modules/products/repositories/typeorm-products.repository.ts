import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../entities/product.entity';
import {
  CursorProductPage,
  OffsetProductPage,
  ProductListFilters,
  ProductRow,
  ProductSort,
  ProductSortOrder,
  ProductsRepository,
} from './products-repository.interface';
import { CursorPayload } from '../../../common/pagination/cursor-pagination';

/**
 * TypeORM implementation of ProductsRepository.
 *
 * The listing query uses a single QueryBuilder with LEFT JOINs:
 *   product + category (relation) + inventory (stock quantity)
 * → exactly ONE SQL statement regardless of page size (no N+1).
 *
 * Unknown sort keys are rejected by the whitelist mapping below — the caller
 * cannot inject arbitrary ORDER BY fragments (SQL injection hardening).
 */
@Injectable()
export class TypeOrmProductsRepository implements ProductsRepository {
  constructor(
    @InjectRepository(Product)
    private readonly repo: Repository<Product>,
  ) {}

  findById(id: string): Promise<Product | null> {
    return this.repo.findOne({
      where: { id },
      relations: { category: true, inventory: true },
    });
  }

  findBySlug(slug: string): Promise<Product | null> {
    return this.repo.findOne({ where: { slug } });
  }

  save(product: Partial<Product>): Promise<Product> {
    return this.repo.save(product);
  }

  remove(product: Product): Promise<void> {
    return this.repo.remove(product) as unknown as Promise<void>;
  }

  async findPage(
    filters: ProductListFilters,
    sort: ProductSort,
    order: ProductSortOrder,
    page: number,
    limit: number,
  ): Promise<OffsetProductPage> {
    const qb = this.baseQuery(filters);
    this.applyOrder(qb, sort, order);

    const total = await qb.clone().getCount();
    qb.skip((page - 1) * limit).take(limit);
    return { rows: await this.run(qb), total };
  }

  async findPageCursor(
    filters: ProductListFilters,
    cursor: CursorPayload | null,
    limit: number,
  ): Promise<CursorProductPage> {
    const qb = this.baseQuery(filters);

    // Keyset predicate: (created_at, id) strictly BEFORE the cursor's row.
    // No cursor → first page (just the ORDER BY). Uses the composite index
    // idx_products_created_at_id.
    if (cursor) {
      qb.andWhere(
        `(p.createdAt < :cursorCreatedAt OR (p.createdAt = :cursorCreatedAt AND p.id < :cursorId))`,
        { cursorCreatedAt: new Date(cursor.createdAt), cursorId: cursor.id },
      );
    }
    qb.orderBy('p.createdAt', 'DESC').addOrderBy('p.id', 'DESC');
    qb.take(limit + 1); // fetch one extra row to know whether more pages exist

    const rows = await this.run(qb);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const last = pageRows[pageRows.length - 1];
    return {
      rows: pageRows,
      hasMore,
      nextCursor: last
        ? { createdAt: last.createdAt.toISOString(), id: last.id }
        : null,
    };
  }

  // ── internals ────────────────────────────────────────────────────────────

  /** Shared FROM/JOIN/filter fragment — one query, all filters composed. */
  private baseQuery(filters: ProductListFilters) {
    const qb = this.repo
      .createQueryBuilder('p')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoin('p.inventory', 'inv')
      .addSelect('inv.quantity', 'stock_quantity');

    if (!filters.includeInactive) {
      qb.andWhere('p.isActive = :active', { active: true });
    }
    if (filters.categorySlug) {
      qb.andWhere('category.slug = :categorySlug', { categorySlug: filters.categorySlug });
    }
    if (filters.search) {
      // ILIKE on name OR description — unindexed LIKE scan is acceptable for a
      // demo catalog; at scale you'd swap in full-text search (see docs/performance.md).
      qb.andWhere('(p.name ILIKE :search OR p.description ILIKE :search)', {
        search: `%${filters.search}%`,
      });
    }
    if (filters.priceMinCents !== undefined) {
      qb.andWhere('p.priceCents >= :priceMin', { priceMin: filters.priceMinCents });
    }
    if (filters.priceMaxCents !== undefined) {
      qb.andWhere('p.priceCents <= :priceMax', { priceMax: filters.priceMaxCents });
    }
    if (filters.inStockOnly) {
      qb.andWhere('inv.quantity IS NOT NULL AND inv.quantity > 0');
    }
    return qb;
  }

  /** Whitelist mapping — prevents arbitrary ORDER BY injection. */
  private applyOrder(qb: import('typeorm').SelectQueryBuilder<Product>, sort: ProductSort, order: ProductSortOrder) {
    const column: Record<ProductSort, string> = {
      createdAt: 'p.createdAt',
      price: 'p.priceCents',
    };
    qb.orderBy(column[sort], order).addOrderBy('p.id', order);
  }

  /** Run the query once and shape raw+entity results into ProductRow. */
  private async run(qb: import('typeorm').SelectQueryBuilder<Product>): Promise<ProductRow[]> {
    const { entities, raw } = await qb.getRawAndEntities();
    return entities.map((entity, index) => {
      const quantity = raw[index] ? Number((raw[index] as Record<string, unknown>)['stock_quantity'] ?? 0) : 0;
      return {
        ...entity,
        inStock: quantity > 0,
        stockQuantity: quantity,
      };
    });
  }
}