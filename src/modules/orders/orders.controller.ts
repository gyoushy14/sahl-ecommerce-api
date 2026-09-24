import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PaginationDto, buildOffsetMeta } from '../../common/pagination/offset-pagination';
import { CreateOrderDto } from './dto/order.dto';
import { OrdersService } from './orders.service';
import { toOrderResponse } from './serializers/order.serializer';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Place an order from the current cart (transactional)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOrderDto) {
    const order = await this.ordersService.createOrder(user, dto);
    return toOrderResponse(order);
  }

  @Get()
  @ApiOperation({ summary: 'List my orders (offset pagination)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: PaginationDto) {
    const { items, total } = await this.ordersService.listForUser(user.sub, query.page, query.limit);
    return {
      items: items.map(toOrderResponse),
      meta: buildOffsetMeta(query.page, query.limit, total),
    };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of my orders (items + products in few queries)' })
  async getOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const order = await this.ordersService.getForUser(user.sub, id, user.role);
    return toOrderResponse(order);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel one of my pending orders' })
  async cancel(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const order = await this.ordersService.cancel(user, id);
    return toOrderResponse(order);
  }
}