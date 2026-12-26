import { MEMBER_HAS_BOOK_MESSAGE, NO_FREE_COPY_MESSAGE } from './loan-rules.js';

export const ONE_ACTIVE_LOAN_PER_COPY = 'loans_one_active_per_copy';
export const ONE_ACTIVE_LOAN_PER_MEMBER_AND_BOOK =
  'loans_one_active_per_member_and_book';

/**
 * The message for a unique violation raised while borrowing, or null when
 * the violated constraint is not one of the loan rules.
 */
export function getBorrowConflictMessage(
  constraint: string | undefined,
): string | null {
  switch (constraint) {
    case ONE_ACTIVE_LOAN_PER_COPY:
      return NO_FREE_COPY_MESSAGE;
    case ONE_ACTIVE_LOAN_PER_MEMBER_AND_BOOK:
      return MEMBER_HAS_BOOK_MESSAGE;
    default:
      return null;
  }
}
