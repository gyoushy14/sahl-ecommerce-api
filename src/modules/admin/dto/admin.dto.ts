import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { PaginationDto } from '../../../common/pagination/offset-pagination';
import { OrderStatus, Role } from '../../../common/types';

export class UpdateUserRoleDto {
  @IsIn(Object.values(Role), { message: `role must be one of: ${Object.values(Role).join(', ')}` })
  role: Role;
}

/** Admin users listing: offset pagination + optional search. */
export class ListUsersQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  search?: string;
}

/** Admin orders listing: offset pagination + optional status filter. */
export class ListOrdersQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(Object.values(OrderStatus), { message: 'status must be a valid order status' })
  status?: OrderStatus;
}