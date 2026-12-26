import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RedisService } from '../src/redis/redis.service';

/**
 * E2E smoke tests with infrastructure mocked out: they prove the HTTP layer,
 * guards, validation and routing work end-to-end without needing a database.
 * DB-backed flows are covered by the unit tests + CI's real Postgres/Redis.
 */
describe('Marketplace API (e2e)', () => {
  let app: INestApplication;

  const prismaMock = {
    product: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    user: { findUnique: jest.fn().mockResolvedValue(null) },
    $connect: jest.fn(),
    $disconnect: jest.fn(),
  };
  const redisMock = {
    getJson: jest.fn().mockResolvedValue(null),
    setJson: jest.fn().mockResolvedValue(undefined),
    delByPrefix: jest.fn().mockResolvedValue(undefined),
    incrementWindow: jest.fn().mockResolvedValue(1),
  };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'e2e-access';
    process.env.JWT_REFRESH_SECRET = 'e2e-refresh';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(RedisService)
      .useValue(redisMock)
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns ok', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('GET /products is public and paginated', async () => {
    const res = await request(app.getHttpServer()).get('/products?page=1&limit=10').expect(200);
    expect(res.body).toMatchObject({ items: [], total: 0, page: 1, limit: 10 });
  });

  it('protected routes reject missing tokens', async () => {
    await request(app.getHttpServer()).get('/orders/mine').expect(401);
    await request(app.getHttpServer()).get('/admin/users').expect(401);
  });

  it('validation rejects malformed registration', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'not-an-email', name: 'X', password: 'short' })
      .expect(400);
  });
});
