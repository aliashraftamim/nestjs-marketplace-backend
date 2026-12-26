import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role, User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto, RegisterDto } from './dto/auth.dto';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/**
 * Auth with short-lived access tokens and rotating refresh tokens.
 *
 * Refresh rotation: every refresh issues a brand-new refresh token and
 * stores only its hash. If an old (already-rotated) token is presented
 * again, it will not match the stored hash — that means the token was
 * replayed, so we revoke the session entirely and force a fresh login.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    const role = dto.role === Role.SELLER ? Role.SELLER : Role.BUYER;
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) throw new ConflictException('Email already registered');

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        role,
        passwordHash: await bcrypt.hash(dto.password, 10),
      },
    });
    return { user: this.publicUser(user), tokens: await this.issueTokens(user) };
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return { user: this.publicUser(user), tokens: await this.issueTokens(user) };
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    let payload: { sub: string; type: string };
    try {
      payload = await this.jwt.verifyAsync(refreshToken, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.type !== 'refresh') throw new UnauthorizedException('Wrong token type');

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user?.refreshTokenHash) throw new UnauthorizedException('Session revoked');

    const matches = this.tokenHashMatches(refreshToken, user.refreshTokenHash);
    if (!matches) {
      // Replayed old token: kill the session.
      await this.prisma.user.update({
        where: { id: user.id },
        data: { refreshTokenHash: null },
      });
      throw new ForbiddenException('Refresh token reuse detected; session revoked');
    }
    return this.issueTokens(user);
  }

  async logout(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: null },
    });
    return { ok: true };
  }

  private async issueTokens(user: User): Promise<TokenPair> {
    const base = { sub: user.id, email: user.email, role: user.role };
    const accessToken = await this.jwt.signAsync(
      { ...base, type: 'access', jti: randomUUID() },
      {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<string>('JWT_ACCESS_TTL', '15m') as never,
      },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...base, type: 'refresh', jti: randomUUID() },
      {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.config.get<string>('JWT_REFRESH_TTL', '7d') as never,
      },
    );
    await this.prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash: this.hashToken(refreshToken) },
    });
    return { accessToken, refreshToken };
  }

  /**
   * Refresh tokens are hashed with SHA-256, not bcrypt: bcrypt truncates
   * input at 72 bytes and a JWT is longer than that, which would make
   * different tokens compare as equal. The token itself is high-entropy,
   * so a fast hash is safe here (unlike passwords, which stay on bcrypt).
   */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private tokenHashMatches(token: string, storedHash: string): boolean {
    const candidate = Buffer.from(this.hashToken(token));
    const stored = Buffer.from(storedHash);
    return candidate.length === stored.length && timingSafeEqual(candidate, stored);
  }

  private publicUser(user: User) {
    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }
}
