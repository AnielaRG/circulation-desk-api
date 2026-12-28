import type { BorrowRejection } from './loan-rules.js';

export const ONE_ACTIVE_LOAN_PER_COPY = 'loans_one_active_per_copy';
export const ONE_ACTIVE_LOAN_PER_MEMBER_AND_BOOK =
  'loans_one_active_per_member_and_book';

/**
 * The error code for a unique violation raised while borrowing, or null when
 * the violated constraint is not one of the loan rules.
 */
export function getBorrowConflictCode(
  constraint: string | undefined,
): Extract<BorrowRejection, 'no_free_copy' | 'member_has_book'> | null {
  switch (constraint) {
    case ONE_ACTIVE_LOAN_PER_COPY:
      return 'no_free_copy';
    case ONE_ACTIVE_LOAN_PER_MEMBER_AND_BOOK:
      return 'member_has_book';
    default:
      return null;
  }
}
