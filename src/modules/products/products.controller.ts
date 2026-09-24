import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { QueryProductsDto } from './dto/query-products.dto';
import { ProductsService } from './products.service';

/**
 * Public catalog endpoints (no authentication required).
 * Write operations live under /admin/products (see Admin module).
 */
@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'List products (offset or cursor pagination + filters)' })
  list(@Query() query: QueryProductsDto) {
    return this.productsService.listPublic(query);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Get one active product by id' })
  getById(@Param('id') id: string) {
    return this.productsService.getPublicById(id);
  }
}