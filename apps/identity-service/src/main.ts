import { NestFactory } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { Logger, ValidationPipe } from "@nestjs/common";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { setupSwagger } from "./swagger";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  app.use(helmet());

  // Without this the OnModuleDestroy hooks that close Kafka clients and the
  // Prisma connection never run on SIGTERM.
  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // CORS_ORIGINS is a comma-separated allow-list. An entry containing '*'
  // (e.g. https://*.inclusa.ai) becomes a regex so credentials can be
  // reflected for any Inclusa subdomain; exact entries stay exact strings.
  const corsOrigins = config
    .get<string>(
      "CORS_ORIGINS",
      "http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3004",
    )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) =>
      origin.includes("*")
        ? new RegExp(
            `^${origin.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*")}$`,
          )
        : origin,
    );

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  setupSwagger(app);

  const port = config.get<number>("PORT", 3001);
  await app.listen(port);
  new Logger("Bootstrap").log(`identity-service listening on ${port}`);
}
bootstrap();
