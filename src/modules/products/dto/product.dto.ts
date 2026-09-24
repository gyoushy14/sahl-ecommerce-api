import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, Matches, Min } from 'class-validator';
import { MAX_DECIMAL_PATTERN } from '../../../common/utils/money';

export const PRICE_PATTERN: RegExp = MAX_DECIMAL_PATTERN;

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  @Length(1, 200)
  name: string;

  @IsOptional()
  @IsString()
  @Length(0, 5000)
  description?: string;

  /** Decimal string, e.g. "19.99" — converted to integer cents server-side. */
  @Matches(PRICE_PATTERN, { message: 'price must be a non-negative decimal with up to 2 places (e.g. 19.99)' })
  price: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;

  @IsOptional()
  @IsUUID(undefined, { message: 'categoryId must be a valid UUID' })
  categoryId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stockQuantity?: number;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @Length(1, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(0, 5000)
  description?: string;

  @IsOptional()
  @Matches(PRICE_PATTERN, { message: 'price must be a non-negative decimal with up to 2 places (e.g. 19.99)' })
  price?: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stockQuantity?: number;
}