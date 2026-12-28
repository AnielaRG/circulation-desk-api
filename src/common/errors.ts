import { HttpException } from '@nestjs/common';
import type { FieldError } from './validation-errors.js';

type ErrorStatus = 400 | 404 | 409;

const REASONS: Record<ErrorStatus, string> = {
  400: 'Bad Request',
  404: 'Not Found',
  409: 'Conflict',
};

interface ErrorEntry<Args extends unknown[]> {
  status: ErrorStatus;
  // The English message and the data that goes with the code; `details` is
  // sent as `{}` when left out.
  describe: (...args: Args) => {
    message: string | string[];
    details?: object;
  };
}

function entry<Args extends unknown[]>(
  status: ErrorStatus,
  describe: ErrorEntry<Args>['describe'],
): ErrorEntry<Args> {
  return { status, describe };
}

/**
 * Every 400, 404 and 409 the API sends, by code. Services throw only through
 * `apiError`, and docs/errors.md describes each row.
 */
export const ERRORS = {
  book_not_found: entry(404, (bookId: string) => ({
    message: `Book ${bookId} not found`,
    details: { bookId },
  })),
  member_not_found: entry(404, (memberId: string) => ({
    message: `Member ${memberId} not found`,
    details: { memberId },
  })),
  loan_not_found: entry(404, (loanId: string) => ({
    message: `Loan ${loanId} not found`,
    details: { loanId },
  })),
  // The message is Nest's own, "Cannot GET /path".
  route_not_found: entry(404, (message: string) => ({ message })),

  isbn_taken: entry(409, (isbn: string) => ({
    message: `A book with ISBN ${isbn} already exists`,
    details: { isbn },
  })),
  email_taken: entry(409, (email: string) => ({
    message: `A member with email ${email} already exists`,
    details: { email },
  })),
  book_has_loans: entry(409, () => ({
    message: 'Cannot delete a book that has loan history',
  })),
  member_has_book: entry(409, () => ({
    message: 'Member already has a copy of this book',
  })),
  member_has_overdue_loan: entry(409, () => ({
    message: 'Member has an overdue loan',
  })),
  no_free_copy: entry(409, () => ({
    message: 'No copy of this book is available',
  })),
  loan_limit_reached: entry(409, (limit: number) => ({
    message: `Member already has ${limit} active loans`,
    details: { limit },
  })),
  loan_already_returned: entry(409, () => ({
    message: 'Loan has already been returned',
  })),

  // The message is the one of the body parser, kept as it was.
  malformed_request: entry(400, (message: string) => ({ message })),
  // The message lists the sentences of class-validator, kept as it was.
  validation_failed: entry(
    400,
    (fields: FieldError[], message: string | string[]) => ({
      message,
      details: { fields },
    }),
  ),
};

export type ErrorCode = keyof typeof ERRORS;

/** The exception for a code, with the arguments its table row asks for. */
export function apiError<Code extends ErrorCode>(
  code: Code,
  ...args: Parameters<(typeof ERRORS)[Code]['describe']>
): HttpException {
  const { status, describe } = ERRORS[code] as ErrorEntry<unknown[]>;
  const { message, details = {} } = describe(...args);
  return new HttpException(
    {
      message,
      error: REASONS[status],
      statusCode: status,
      errorCode: code,
      details,
    },
    status,
    { errorCode: code },
  );
}
