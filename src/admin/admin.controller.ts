import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminService } from './admin.service';
import { ModerateProductDto } from './dto/admin.dto';

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  listUsers() {
    return this.admin.listUsers();
  }

  @Get('orders')
  listOrders() {
    return this.admin.listOrders();
  }

  @Get('stats')
  stats() {
    return this.admin.stats();
  }

  @Patch('products/:id/moderate')
  moderateProduct(@Param('id') id: string, @Body() dto: ModerateProductDto) {
    return this.admin.moderateProduct(id, dto.status);
  }
}
