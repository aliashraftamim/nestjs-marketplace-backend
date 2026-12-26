import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ProductStatus, Role } from '@prisma/client';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';

const LIST_CACHE_PREFIX = 'products:list:';
const LIST_CACHE_TTL_SECONDS = 60;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Public catalogue. Cached in Redis for 60s; invalidated on any write. */
  async list(page = 1, limit = 20) {
    const cacheKey = `${LIST_CACHE_PREFIX}${page}:${limit}`;
    const cached = await this.redis.getJson<unknown>(cacheKey);
    if (cached) return cached;

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where: { status: ProductStatus.ACTIVE },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, title: true, description: true, priceCents: true,
          currency: true, stock: true, imageUrl: true, sellerId: true, createdAt: true,
        },
      }),
      this.prisma.product.count({ where: { status: ProductStatus.ACTIVE } }),
    ]);
    const result = { items, total, page, limit };
    await this.redis.setJson(cacheKey, result, LIST_CACHE_TTL_SECONDS);
    return result;
  }

  async getById(id: string) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product || product.status === ProductStatus.REMOVED) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  async create(seller: AuthenticatedUser, dto: CreateProductDto) {
    const product = await this.prisma.product.create({
      data: { ...dto, sellerId: seller.id },
    });
    await this.redis.delByPrefix(LIST_CACHE_PREFIX);
    return product;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateProductDto) {
    const product = await this.getById(id);
    if (product.sellerId !== user.id && user.role !== Role.ADMIN) {
      throw new ForbiddenException('You can only edit your own products');
    }
    const updated = await this.prisma.product.update({ where: { id }, data: dto });
    await this.redis.delByPrefix(LIST_CACHE_PREFIX);
    return updated;
  }

  async remove(user: AuthenticatedUser, id: string) {
    const product = await this.getById(id);
    if (product.sellerId !== user.id && user.role !== Role.ADMIN) {
      throw new ForbiddenException('You can only remove your own products');
    }
    // Soft delete: order history keeps referencing the product row.
    const removed = await this.prisma.product.update({
      where: { id },
      data: { status: ProductStatus.REMOVED },
    });
    await this.redis.delByPrefix(LIST_CACHE_PREFIX);
    return removed;
  }
}
