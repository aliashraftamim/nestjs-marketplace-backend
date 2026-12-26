import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { OrderStatus, ProductStatus, Role } from '@prisma/client';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersGateway } from '../realtime/orders.gateway';
import { CreateOrderDto } from './dto/order.dto';
import { assertTransition } from './order-state-machine';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: OrdersGateway,
  ) {}

  /**
   * Creates an order in PENDING_PAYMENT and reserves stock atomically:
   * product lookup, stock check, decrement and order creation all happen
   * in one transaction, so two buyers cannot buy the last unit twice.
   * Prices are snapshotted onto order items — later price edits never
   * change what an existing order cost.
   */
  async create(buyer: AuthenticatedUser, dto: CreateOrderDto) {
    return this.prisma.$transaction(async (tx) => {
      let totalCents = 0;
      const items: { productId: string; quantity: number; unitPriceCents: number }[] = [];

      for (const item of dto.items) {
        const product = await tx.product.findUnique({ where: { id: item.productId } });
        if (!product || product.status !== ProductStatus.ACTIVE) {
          throw new NotFoundException(`Product ${item.productId} not available`);
        }
        if (product.stock < item.quantity) {
          throw new BadRequestException(`Insufficient stock for "${product.title}"`);
        }
        await tx.product.update({
          where: { id: product.id },
          data: { stock: { decrement: item.quantity } },
        });
        totalCents += product.priceCents * item.quantity;
        items.push({
          productId: product.id,
          quantity: item.quantity,
          unitPriceCents: product.priceCents,
        });
      }

      return tx.order.create({
        data: { buyerId: buyer.id, totalCents, items: { create: items } },
        include: { items: true },
      });
    });
  }

  async listMine(buyer: AuthenticatedUser) {
    return this.prisma.order.findMany({
      where: { buyerId: buyer.id },
      orderBy: { createdAt: 'desc' },
      include: { items: true, payment: true },
    });
  }

  async getById(user: AuthenticatedUser, id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: { items: { include: { product: true } }, payment: true },
    });
    if (!order) throw new NotFoundException('Order not found');
    const isBuyer = order.buyerId === user.id;
    const isSeller = order.items.some((item) => item.product.sellerId === user.id);
    if (!isBuyer && !isSeller && user.role !== Role.ADMIN) {
      throw new ForbiddenException('Not your order');
    }
    return order;
  }

  /** Seller/admin-driven transitions (confirm, ship, deliver, refund). */
  async transition(user: AuthenticatedUser, id: string, to: OrderStatus) {
    const order = await this.getById(user, id);
    assertTransition(order.status, to);
    const updated = await this.prisma.order.update({
      where: { id },
      data: { status: to },
      include: { items: true },
    });
    if (to === OrderStatus.CANCELLED) await this.restoreStock(order.id);
    this.gateway.emitOrderStatus(id, to);
    return updated;
  }

  async cancel(buyer: AuthenticatedUser, id: string) {
    const order = await this.getById(buyer, id);
    if (order.buyerId !== buyer.id && buyer.role !== Role.ADMIN) {
      throw new ForbiddenException('Only the buyer can cancel this order');
    }
    assertTransition(order.status, OrderStatus.CANCELLED);
    const updated = await this.prisma.order.update({
      where: { id },
      data: { status: OrderStatus.CANCELLED },
      include: { items: true },
    });
    await this.restoreStock(id);
    this.gateway.emitOrderStatus(id, OrderStatus.CANCELLED);
    return updated;
  }

  private async restoreStock(orderId: string) {
    const items = await this.prisma.orderItem.findMany({ where: { orderId } });
    await this.prisma.$transaction(
      items.map((item) =>
        this.prisma.product.update({
          where: { id: item.productId },
          data: { stock: { increment: item.quantity } },
        }),
      ),
    );
  }
}
