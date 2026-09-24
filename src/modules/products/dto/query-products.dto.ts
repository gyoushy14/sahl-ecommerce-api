import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import { MAX_LIMIT } from '../../../common/pagination/offset-pagination';
import { PRICE_PATTERN } from './product.dto';

/**
 * Product listing query.
 *
 * Supports BOTH pagination styles (mutually exclusive — enforced in the
 * service with a 400 when both are sent):
 *   ?page=1&limit=20        offset pagination
 *   ?cursor=...&limit=20    cursor (keyset) pagination
 *
 * Every bound is validated; limit is capped at MAX_LIMIT so a client can
 * never ask the DB for an unbounded page.
 */
export class QueryProductsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page must be an integer' })
  @Min(1, { message: 'page must be >= 1' })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LIMIT, { message: `limit must be <= ${MAX_LIMIT}` })
  limit?: number = 20;

  @IsOptional()
  @IsString()
  @Length(1, 400)
  cursor?: string;

  /** Category slug filter, e.g. ?category=electronics */
  @IsOptional()
  @IsString()
  @Length(1, 120)
  category?: string;

  /** Free-text search on name/description. */
  @IsOptional()
  @IsString()
  @Length(2, 100)
  search?: string;

  /** Lower bound, decimal string: ?minPrice=10.00 */
  @IsOptional()
  @Matches(PRICE_PATTERN, { message: 'minPrice must be a decimal with up to 2 places' })
  minPrice?: string;

  /** Upper bound, decimal string: ?maxPrice=49.99 */
  @IsOptional()
  @Matches(PRICE_PATTERN, { message: 'maxPrice must be a decimal with up to 2 places' })
  maxPrice?: string;

  /** Only products currently in stock. */
  @IsOptional()
  @Type(() => Boolean)
  @IsIn([true, false])
  inStock?: boolean;

  @IsOptional()
  @IsIn(['createdAt', 'price'], { message: "sort must be one of: createdAt, price" })
  sort?: 'createdAt' | 'price' = 'createdAt';

  @IsOptional()
  @IsIn(['asc', 'desc'], { message: "order must be one of: asc, desc" })
  order?: 'asc' | 'desc' = 'desc';
}