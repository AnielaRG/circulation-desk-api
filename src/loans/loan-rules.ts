export const MAX_ACTIVE_LOANS = 3;
export const LOAN_PERIOD_DAYS = 14;

const DAY_MS = 86_400_000; // 24 * 60 * 60 * 1000

export function calculateDueDate(loanedAt: Date): Date {
  return new Date(loanedAt.getTime() + LOAN_PERIOD_DAYS * DAY_MS);
}

export interface BorrowCheck {
  bookOnLoan: boolean;
  activeLoansCount: number;
}

/** Returns a reason why the loan is not allowed, or null if it is allowed. */
export function getBorrowRejection({
  bookOnLoan,
  activeLoansCount,
}: BorrowCheck): string | null {
  if (bookOnLoan) {
    return 'Book is already on loan';
  }
  if (activeLoansCount >= MAX_ACTIVE_LOANS) {
    return `Member already has ${MAX_ACTIVE_LOANS} active loans`;
  }
  return null;
}
