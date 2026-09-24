import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { slugify } from '../../common/utils/slugify';
import { toCents } from '../../common/utils/money';
import { decodeCursor, encodeCursor, CursorPayload } from '../../common/pagination/cursor-pagination';
import { buildOffsetMeta } from '../../common/pagination/offset-pagination';
import { Inventory } from './entities/inventory.entity';
import { Product } from './entities/product.entity';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';
import { QueryProductsDto } from './dto/query-products.dto';
import {
  PRODUCTS_REPOSITORY,
  ProductListFilters,
  ProductSort,
  ProductSortOrder,
  ProductsRepository,
} from './repositories/products-repository.interface';
import { ProductResponse, toProductResponse } from './serializers/product.serializer';

/**
 * Catalog business logic. Controllers stay thin: they only translate HTTP to
 * service calls and serialize results.
 */
@Injectable()
export class ProductsService {
  constructor(
    @Inject(PRODUCTS_REPOSITORY) private readonly products: ProductsRepository,
    @InjectRepository(Inventory) private readonly inventory: Repository<Inventory>,
    private readonly dataSource: DataSource,
  ) {}

  // ── Public listing (offset OR cursor) ───────────────────────────────────

  async listPublic(query: QueryProductsDto) {
    const limit = query.limit ?? 20;

    if (query.cursor && query.page) {
      throw new BadRequestException('Use either ?cursor= or ?page= — not both');
    }

    const filters = this.toFilters(query);

    // ── Cursor (keyset) mode — the DEFAULT for plain listings ─────────────
    // The very first page (no cursor yet) already returns meta.nextCursor, so
    // a client can walk pages indefinitely without touching OFFSET. Keyset is
    // stable under concurrent INSERTs (no duplicate/skipped rows), at the cost
    // of no total count — clients that need totals opt into ?page= (offset).
    if (!query.page) {
      let cursorPayload: CursorPayload | null = null;
      if (query.cursor) {
        try {
          cursorPayload = decodeCursor(query.cursor);
        } catch {
          throw new BadRequestException('Invalid cursor');
        }
      }
      const page = await this.products.findPageCursor(filters, cursorPayload, limit);
      return {
        items: page.rows.map(toProductResponse),
        meta: {
          limit,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
        },
      };
    }

    // ── Offset mode (?page=N&limit=M) — includes totals for legacy clients ─
    const sort: ProductSort = query.sort ?? 'createdAt';
    const order: ProductSortOrder = (query.order ?? 'desc').toUpperCase() as ProductSortOrder;
    const result = await this.products.findPage(filters, sort, order, query.page, limit);
    return {
      items: result.rows.map(toProductResponse),
      meta: buildOffsetMeta(query.page, limit, result.total),
    };
  }

  /** Anonymous/regular users never see inactive products. */
  async getPublicById(id: string): Promise<ProductResponse> {
    const product = await this.products.findById(id);
    if (!product || !product.isActive) throw new NotFoundException('Product not found');
    return toProductResponse(product);
  }

  /** Admin/manager read that CAN see inactive products. */
  async getAdminById(id: string): Promise<ProductResponse> {
    const product = await this.products.findById(id);
    if (!product) throw new NotFoundException('Product not found');
    return toProductResponse(product);
  }

  // ── Admin writes ────────────────────────────────────────────────────────

  async create(dto: CreateProductDto): Promise<ProductResponse> {
    const priceCents = toCents(dto.price);
    const slug = await this.uniqueSlug(slugify(dto.name));

    // Product + inventory row are created atomically (one transaction).
    return this.dataSource.transaction(async (manager) => {
      const product = await manager.save(manager.create(Product, {
        name: dto.name,
        slug,
        description: dto.description ?? null,
        priceCents,
        currency: dto.currency ?? 'USD',
        categoryId: dto.categoryId ?? null,
        isActive: dto.isActive ?? true,
      }));
      await manager.save(
        manager.create(Inventory, { productId: product.id, quantity: dto.stockQuantity ?? 0 }),
      );
      const withRelations = await manager.findOne(Product, {
        where: { id: product.id },
        relations: { category: true, inventory: true },
      });
      return toProductResponse(withRelations!);
    });
  }

  async update(id: string, dto: UpdateProductDto): Promise<ProductResponse> {
    return this.dataSource.transaction(async (manager) => {
      const product = await manager.findOne(Product, { where: { id } });
      if (!product) throw new NotFoundException('Product not found');

      if (dto.name !== undefined && dto.name !== product.name) {
        product.name = dto.name;
        product.slug = await this.uniqueSlug(slugify(dto.name), id);
      }
      if (dto.description !== undefined) product.description = dto.description;
      if (dto.price !== undefined) product.priceCents = toCents(dto.price);
      if (dto.currency !== undefined) product.currency = dto.currency;
      if (dto.categoryId !== undefined) product.categoryId = dto.categoryId;
      if (dto.isActive !== undefined) product.isActive = dto.isActive;

      await manager.save(product);

      if (dto.stockQuantity !== undefined) {
        const inventory = await manager.findOne(Inventory, { where: { productId: id } });
        if (!inventory) {
          await manager.save(manager.create(Inventory, { productId: id, quantity: dto.stockQuantity }));
        } else {
          inventory.quantity = dto.stockQuantity;
          await manager.save(inventory);
        }
      }

      const withRelations = await manager.findOne(Product, {
        where: { id },
        relations: { category: true, inventory: true },
      });
      return toProductResponse(withRelations!);
    });
  }

  async remove(id: string): Promise<void> {
    const product = await this.products.findById(id);
    if (!product) throw new NotFoundException('Product not found');
    // Order history is preserved: order_items keep their snapshots (productId
    // becomes nullable via ON DELETE SET NULL).
    await this.products.remove(product);
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private toFilters(query: QueryProductsDto): ProductListFilters {
    return {
      categorySlug: query.category,
      search: query.search,
      priceMinCents: query.minPrice !== undefined ? toCents(query.minPrice) : undefined,
      priceMaxCents: query.maxPrice !== undefined ? toCents(query.maxPrice) : undefined,
      inStockOnly: query.inStock === true,
    };
  }

  private async uniqueSlug(base: string, excludeId?: string): Promise<string> {
    let candidate = base;
    let suffix = 2;
    while (true) {
      const existing = await this.products.findBySlug(candidate);
      if (!existing || existing.id === excludeId) return candidate;
      candidate = `${base}-${suffix++}`;
    }
  }

  // used by admin products controller for slug uniqueness errors
  slugConflict(): ConflictException {
    return new ConflictException('A product with this slug already exists');
  }
}