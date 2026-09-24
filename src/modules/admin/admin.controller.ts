import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BareResponse } from '../../common/decorators/bare-response.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { buildOffsetMeta } from '../../common/pagination/offset-pagination';
import { Role, OrderStatus } from '../../common/types';
import { ListOrdersQueryDto, ListUsersQueryDto, UpdateUserRoleDto } from './dto/admin.dto';
import { Order } from '../orders/entities/order.entity';
import { OrdersService } from '../orders/orders.service';
import { toOrderResponse } from '../orders/serializers/order.serializer';
import { toPublicUser, UsersService } from '../users/users.service';
import { Product } from '../products/entities/product.entity';

@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin')
@Roles(Role.ADMIN) // every endpoint in this controller requires the ADMIN role
export class AdminController {
  constructor(
    private readonly usersService: UsersService,
    private readonly ordersService: OrdersService,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Product) private readonly products: Repository<Product>,
  ) {}

  // ── User management ──────────────────────────────────────────────────────

  @Get('users')
  @ApiOperation({ summary: 'List users (admin only)' })
  async listUsers(@Query() query: ListUsersQueryDto) {
    const result = await this.usersService.findPage(query.page, query.limit, query.search);
    return {
      items: result.users,
      meta: buildOffsetMeta(query.page, query.limit, result.total),
    };
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Get one user (admin only)' })
  async getUser(@Param('id') id: string) {
    return toPublicUser(await this.usersService.getProfile(id));
  }

  @Patch('users/:id/role')
  @ApiOperation({ summary: "Change a user's role (admin only)" })
  async changeRole(@Param('id') id: string, @Body() dto: UpdateUserRoleDto) {
    return this.usersService.changeRole(id, dto.role);
  }

  // ── Order management ─────────────────────────────────────────────────────

  @Get('orders')
  @ApiOperation({ summary: 'List all orders, optionally filtered by status (admin only)' })
  async listOrders(@Query() query: ListOrdersQueryDto) {
    const { items, total } = await this.ordersService.findForAdmin(
      query.page,
      query.limit,
      query.status,
    );
    return {
      items: items.map(toOrderResponse),
      meta: buildOffsetMeta(query.page, query.limit, total),
    };
  }

  // ── Stats ────────────────────────────────────────────────────────────────

  @Get('stats')
  @BareResponse()
  @ApiOperation({ summary: 'Small dashboard stats (admin only)' })
  async stats() {
    const [totalUsers, activeProducts, revenueRow] = await Promise.all([
      this.usersService.findPage(1, 1).then((r) => r.total),
      this.products.count({ where: { isActive: true } }),
      this.orders
        .createQueryBuilder('order')
        .select('COALESCE(SUM(order.total_cents), 0)', 'revenueCents')
        .addSelect('COUNT(*)', 'paidOrders')
        .where('order.status = :status', { status: OrderStatus.PAID })
        .getRawOne<{ revenueCents: string; paidOrders: string }>(),
    ]);
    return {
      users: totalUsers,
      activeProducts,
      paidOrders: parseInt(revenueRow?.paidOrders ?? '0', 10),
      revenueCents: parseInt(revenueRow?.revenueCents ?? '0', 10),
      revenue: (parseInt(revenueRow?.revenueCents ?? '0', 10) / 100).toFixed(2),
      timestamp: new Date().toISOString(),
    };
  }
}