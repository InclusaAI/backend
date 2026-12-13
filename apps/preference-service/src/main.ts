import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setupSwagger } from './swagger';
import { Transport, MicroserviceOptions } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
import { kafkaClientConfig } from '@inclusaai/kafka-contracts';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // Validates nested DTOs (customProfile enums/ranges) the same way the other
  // services do; without this the DTO decorators never ran in production.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Without this the OnModuleDestroy hooks that close the Kafka client and the
  // Prisma connection never run on SIGTERM.
  app.enableShutdownHooks();

  // The frontend calls this service directly (there is no gateway), so its
  // origin must be allowed or browsers block every request. A `*` entry such
  // as https://*.inclusa.ai becomes a regex so credentials reflect per-origin.
  const corsOrigins = configService
    .get<string>(
      'CORS_ORIGINS',
      'http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004',
    )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) =>
      origin.includes('*')
        ? new RegExp(
            `^${origin.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*')}$`,
          )
        : origin,
    );

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  // Connect Kafka microservice for publishing events
  app.connectMicroservice<MicroserviceOptions>({
    transport: Transport.KAFKA,
    options: {
      client: {
        clientId: 'preference-service',
        ...kafkaClientConfig(),
      },
    },
  });

  setupSwagger(app);

  const port = configService.get<number>('PORT') || 3003;
  await app.startAllMicroservices();
  await app.listen(port);
}
bootstrap();
