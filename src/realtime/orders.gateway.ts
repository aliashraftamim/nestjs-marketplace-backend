import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection, WebSocketGateway, WebSocketServer,
} from '@nestjs/websockets';
import { OrderStatus } from '@prisma/client';
import { Server, Socket } from 'socket.io';

/**
 * Real-time order status over Socket.io.
 * Clients connect with their access token and join `order:<id>` rooms
 * (via the `join-order` event); the API emits `order:status` on every
 * state-machine transition, including ones triggered by Stripe webhooks.
 */
@WebSocketGateway({ namespace: '/orders', cors: { origin: true } })
export class OrdersGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(OrdersGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ??
        client.handshake.headers.authorization?.replace('Bearer ', '');
      if (!token) throw new Error('missing token');
      const payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      });
      client.data.userId = payload.sub;
      client.on('join-order', (orderId: string) => {
        void client.join(`order:${orderId}`);
      });
    } catch {
      this.logger.warn(`Rejected socket ${client.id}: invalid token`);
      client.disconnect(true);
    }
  }

  emitOrderStatus(orderId: string, status: OrderStatus) {
    this.server?.to(`order:${orderId}`).emit('order:status', { orderId, status });
  }
}
