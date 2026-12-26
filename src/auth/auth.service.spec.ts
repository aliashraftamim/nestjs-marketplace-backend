import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const config = {
    get: (key: string, fallback?: string) =>
      ({
        JWT_ACCESS_SECRET: 'test-access',
        JWT_REFRESH_SECRET: 'test-refresh',
        JWT_ACCESS_TTL: '15m',
        JWT_REFRESH_TTL: '7d',
      })[key] ?? fallback,
  } as unknown as ConfigService;

  let prisma: {
    user: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
  };
  let service: AuthService;
  const jwt = new JwtService({});

  const baseUser = {
    id: 'user-1',
    email: 'buyer@example.com',
    name: 'Demo Buyer',
    role: Role.BUYER,
    passwordHash: '',
    refreshTokenHash: null as string | null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    baseUser.passwordHash = await bcrypt.hash('password123', 4);
    baseUser.refreshTokenHash = null;
    prisma = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue(baseUser),
      },
    };
    service = new AuthService(prisma as unknown as PrismaService, jwt, config);
  });

  it('logs in with correct credentials and stores only a refresh-token hash', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser);
    const result = await service.login({ email: baseUser.email, password: 'password123' });
    expect(result.tokens.accessToken).toBeTruthy();
    expect(result.tokens.refreshToken).toBeTruthy();
    const stored = prisma.user.update.mock.calls[0][0].data.refreshTokenHash as string;
    expect(stored).not.toBe(result.tokens.refreshToken);
    const { createHash } = await import('crypto');
    expect(stored).toBe(createHash('sha256').update(result.tokens.refreshToken).digest('hex'));
  });

  it('rejects a wrong password', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser);
    await expect(
      service.login({ email: baseUser.email, password: 'wrong-password' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rotates the refresh token and revokes the session on reuse', async () => {
    prisma.user.findUnique.mockResolvedValue(baseUser);
    const { tokens } = await service.login({ email: baseUser.email, password: 'password123' });
    const firstHash = prisma.user.update.mock.calls.at(-1)[0].data.refreshTokenHash as string;

    // First refresh: stored hash matches the presented token -> new pair.
    prisma.user.findUnique.mockResolvedValue({ ...baseUser, refreshTokenHash: firstHash });
    const rotated = await service.refresh(tokens.refreshToken);
    expect(rotated.refreshToken).not.toBe(tokens.refreshToken);
    const secondHash = prisma.user.update.mock.calls.at(-1)[0].data.refreshTokenHash as string;

    // Replaying the OLD token now fails and revokes the session.
    prisma.user.findUnique.mockResolvedValue({ ...baseUser, refreshTokenHash: secondHash });
    await expect(service.refresh(tokens.refreshToken)).rejects.toThrow(ForbiddenException);
    expect(prisma.user.update.mock.calls.at(-1)[0].data.refreshTokenHash).toBeNull();
  });

  it('never lets registration claim the ADMIN role', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(({ data }) =>
      Promise.resolve({ ...baseUser, ...data }),
    );
    const result = await service.register({
      email: 'sneaky@example.com',
      name: 'Sneaky',
      password: 'password123',
      role: Role.ADMIN,
    });
    expect(result.user.role).toBe(Role.BUYER);
  });
});
