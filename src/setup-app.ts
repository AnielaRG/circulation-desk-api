import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ErrorCodeFilter } from './common/error-code.filter.js';
import { apiError } from './common/errors.js';
import { describeValidationErrors } from './common/validation-errors.js';

/** Shared setup used by main.ts and by the e2e tests. */
export function setupApp(app: INestApplication): void {
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      // The target lets describeValidationErrors read the limits of a rule.
      validationError: { target: true },
      exceptionFactory: (errors) =>
        apiError(
          'validation_failed',
          describeValidationErrors(errors),
          // The same sentences Nest's own factory sends.
          errors.flatMap((error) => Object.values(error.constraints ?? {})),
        ),
    }),
  );
  app.useGlobalFilters(
    new ErrorCodeFilter(app.get(HttpAdapterHost).httpAdapter),
  );
}
