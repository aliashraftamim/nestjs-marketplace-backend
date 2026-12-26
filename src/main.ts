import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody: Stripe webhook signature verification needs the exact bytes.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const config = app.get(ConfigService);

  app.use(helmet());
  app.enableCors();
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );

  const swagger = new DocumentBuilder()
    .setTitle('Marketplace Backend API')
    .setDescription(
      'Two-sided marketplace: JWT auth with refresh rotation, seller products, ' +
        'order state machine, Stripe checkout + idempotent webhooks, real-time ' +
        'order status over Socket.io, Redis cache + rate limiting.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));

  const port = Number(config.get('PORT', 3000));
  await app.listen(port);
  new Logger('Bootstrap').log(`Listening on http://localhost:${port} (docs at /docs)`);
}

void bootstrap();
