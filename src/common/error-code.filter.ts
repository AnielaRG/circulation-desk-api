import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { apiError } from './errors.js';

/**
 * Gives a code to the errors Nest raises by itself: an unknown route and a
 * body that is not valid JSON. Errors thrown through `apiError` already have
 * one, and everything else, the 500 included, is left to Nest.
 */
@Catch()
export class ErrorCodeFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    super.catch(this.withCode(exception), host);
  }

  private withCode(exception: unknown): unknown {
    if (exception instanceof HttpException) {
      if (exception.errorCode !== undefined) {
        return exception;
      }
      switch (exception.getStatus()) {
        case 404:
          return apiError('route_not_found', exception.message);
        case 400:
          return apiError('malformed_request', exception.message);
        default:
          return exception;
      }
    }
    // The body parser throws an "http-errors" error, not an HttpException.
    if (this.isHttpError(exception) && exception.statusCode === 400) {
      return apiError('malformed_request', this.getHttpErrorMessage(exception));
    }
    return exception;
  }
}
