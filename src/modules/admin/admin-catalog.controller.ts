import { Body, Controller, Delete, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/types';
import { CategoriesService } from '../categories/categories.service';
import { CreateCategoryDto, UpdateCategoryDto } from '../categories/dto/category.dto';
import { CreateProductDto, UpdateProductDto } from '../products/dto/product.dto';
import { ProductsService } from '../products/products.service';

/**
 * Catalog management endpoints.
 *
 * Note the path prefixes: product WRITE operations live under /admin, mirroring
 * the REST contract from the requirements (POST /admin/products, ...).
 * They reuse the SAME services as the public API — an admin product is the
 * same entity, just with elevated privileges.
 *
 * ADMIN and MANAGER roles are allowed here (granular RBAC demo); user-role
 * management in AdminController stays ADMIN-only.
 */
@ApiTags('Admin')
@ApiBearerAuth()
@Controller('admin')
@Roles(Role.ADMIN, Role.MANAGER)
export class AdminCatalogController {
  constructor(
    private readonly productsService: ProductsService,
    private readonly categoriesService: CategoriesService,
  ) {}

  // ── Products ─────────────────────────────────────────────────────────────

  @Post('products')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a product (admin/manager)' })
  createProduct(@Body() dto: CreateProductDto) {
    return this.productsService.create(dto);
  }

  @Patch('products/:id')
  @ApiOperation({ summary: 'Update a product (admin/manager)' })
  updateProduct(@Param('id') id: string, @Body() dto: UpdateProductDto) {
    return this.productsService.update(id, dto);
  }

  @Delete('products/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a product (admin/manager)' })
  async deleteProduct(@Param('id') id: string): Promise<void> {
    await this.productsService.remove(id);
  }

  @Post('categories')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a category (admin/manager)' })
  createCategory(@Body() dto: CreateCategoryDto) {
    return this.categoriesService.create(dto);
  }

  @Patch('categories/:id')
  @ApiOperation({ summary: 'Update a category (admin/manager)' })
  updateCategory(@Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return this.categoriesService.update(id, dto);
  }

  @Delete('categories/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a category (admin/manager)' })
  async deleteCategory(@Param('id') id: string): Promise<void> {
    await this.categoriesService.remove(id);
  }
}