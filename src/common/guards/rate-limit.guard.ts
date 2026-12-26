import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../redis/redis.service';

/**
 * Redis fixed-window rate limiter, keyed by user id when authenticated
 * and by IP otherwise. Fails open if Redis is unavailable.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const max = Number(this.config.get('RATE_LIMIT_MAX', 120));
    const windowSeconds = Number(this.config.get('RATE_LIMIT_WINDOW_SECONDS', 60));
    const identity = request.user?.id ?? request.ip ?? 'anonymous';
    const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
    const count = await this.redis.incrementWindow(
      `rate:${identity}:${bucket}`,
      windowSeconds,
    );
    if (count !== null && count > max) {
      throw new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
