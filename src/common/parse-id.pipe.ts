import {
  ArgumentMetadata,
  BadRequestException,
  Injectable,
  ParseUUIDPipe,
} from '@nestjs/common';
import { apiError } from './errors.js';

/**
 * `ParseUUIDPipe` that also names the parameter, so a bad id in a path is a
 * `validation_failed` like a bad value in a body.
 */
@Injectable()
export class ParseIdPipe extends ParseUUIDPipe {
  override async transform(value: string, metadata: ArgumentMetadata) {
    try {
      return await super.transform(value, metadata);
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw apiError(
          'validation_failed',
          [{ field: metadata.data ?? 'id', rule: 'invalid_format' }],
          error.message,
        );
      }
      throw error;
    }
  }
}
