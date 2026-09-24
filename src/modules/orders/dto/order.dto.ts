import { IsIn, IsOptional, IsUUID } from 'class-validator';

export class CreateOrderDto {
  /** Buyer's saved address (user's own address book). Optional. */
  @IsOptional()
  @IsUUID(undefined, { message: 'addressId must be a valid UUID' })
  addressId?: string;
}

/** Admin-only order state transitions (validated against the state machine). */
export class UpdateOrderStatusDto {
  @IsIn(['confirmed', 'processing', 'shipped', 'delivered', 'cancelled'], {
    message: 'status must be one of: confirmed, processing, shipped, delivered, cancelled',
  })
  status: string;
}