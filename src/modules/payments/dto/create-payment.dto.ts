import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreatePaymentDto {
  @ApiProperty({ description: 'Order to pay for' })
  @IsUUID(undefined, { message: 'orderId must be a valid UUID' })
  orderId: string;
}