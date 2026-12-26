import {
  Controller, Headers, Param, Post, RawBodyRequest, Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @ApiBearerAuth()
  @Roles(Role.BUYER, Role.ADMIN)
  @Post('orders/:orderId/checkout')
  checkout(@CurrentUser() user: AuthenticatedUser, @Param('orderId') orderId: string) {
    return this.payments.createCheckoutSession(user, orderId);
  }

  /**
   * Stripe webhook. Public by necessity — authenticity comes from the
   * signature check against the raw body, not from a JWT.
   */
  @Public()
  @Post('webhook')
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    return this.payments.handleWebhook(req.rawBody ?? Buffer.alloc(0), signature);
  }
}
