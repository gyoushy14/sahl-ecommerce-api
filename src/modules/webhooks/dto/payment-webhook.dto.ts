import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Length, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { PaymentEventType } from '../../../common/types';

export class PaymentWebhookDataDto {
  /** Our internal payment id — allows finding the local payment record. */
  @ApiProperty({ example: 'a-payment-uuid' })
  @IsUUID()
  paymentReference: string;

  /** Provider payment id (e.g. "pay_123") when known. */
  @ApiProperty({ example: 'pay_123', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  providerPaymentId?: string;

  @ApiProperty({ example: 4999 })
  @IsInt()
  @Min(0)
  amountCents: number;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @Length(3, 3)
  currency: string;
}

export class PaymentWebhookDto {
  /** Provider event id (e.g. "evt_123"). Dedup key — sent on EVERY delivery. */
  @ApiProperty({ example: 'evt_123' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  eventId: string;

  @ApiProperty({ enum: PaymentEventType, example: PaymentEventType.PAYMENT_SUCCEEDED })
  @IsIn(Object.values(PaymentEventType), { message: 'type must be a known payment event' })
  type: PaymentEventType;

  @ApiProperty({ example: '2026-01-01T10:00:00.000Z' })
  @IsString()
  @Length(20, 40)
  occurredAt: string;

  @ApiProperty({ type: PaymentWebhookDataDto })
  @ValidateNested()
  @Type(() => PaymentWebhookDataDto)
  data: PaymentWebhookDataDto;
}