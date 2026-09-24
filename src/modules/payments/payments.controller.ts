import { Body, Controller, Get, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreatePaymentDto } from './dto/create-payment.dto';
import { Payment } from './entities/payment.entity';
import { PaymentsService } from './payments.service';
import { toPaymentResponse } from './serializers/payment.serializer';

/** Attach the reconciliation report to the serialized payment response. */
function toReconciledResponse(payment: Payment & { reconciliation?: unknown }) {
  const { reconciliation, ...rest } = payment;
  return { ...toPaymentResponse(rest), reconciliation: reconciliation ?? null };
}

@ApiTags('Payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @HttpCode(201)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key preventing duplicate charges (e.g. payment-order-123). Replays return the SAME payment.',
  })
  @ApiOperation({ summary: 'Pay an order (idempotent, requires Idempotency-Key header)' })
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreatePaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('x-payment-scenario') scenario?: string,
  ) {
    const payment = await this.paymentsService.initiatePayment(user, dto.orderId, idempotencyKey ?? '', scenario);
    return toPaymentResponse(payment);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get payment status + attempt history' })
  async getOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const payment = await this.paymentsService.getPayment(user, id);
    return toPaymentResponse(payment);
  }

  @Post(':id/reconcile')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask the provider for ground truth and fix local state (crash-recovery demo)',
  })
  async reconcile(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const payment = await this.paymentsService.reconcile(user, id);
    return toReconciledResponse(payment);
  }
}