import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Shared setup used by main.ts and by the e2e tests. */
export function setupApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}
