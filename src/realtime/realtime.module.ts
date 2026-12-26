import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { OrdersGateway } from './orders.gateway';

@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [OrdersGateway],
  exports: [OrdersGateway],
})
export class RealtimeModule {}
