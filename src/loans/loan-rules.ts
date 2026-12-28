import type { ErrorCode } from '../common/errors.js';

export const MAX_ACTIVE_LOANS = 3;
export const LOAN_PERIOD_DAYS = 14;

const DAY_MS = 86_400_000; // 24 * 60 * 60 * 1000

export function calculateDueDate(loanedAt: Date): Date {
  return new Date(loanedAt.getTime() + LOAN_PERIOD_DAYS * DAY_MS);
}

export const LOAN_STATUSES = ['current', 'overdue', 'returned'] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

export interface LoanDates {
  dueAt: Date;
  returnedAt: Date | null;
}

/** A loan is overdue when it is not returned and `now` is after the due date. */
export function isOverdue(
  { dueAt, returnedAt }: LoanDates,
  now: Date,
): boolean {
  return returnedAt === null && now.getTime() > dueAt.getTime();
}

/** The three statuses never overlap: every loan has exactly one. */
export function getLoanStatus(loan: LoanDates, now: Date): LoanStatus {
  if (loan.returnedAt !== null) {
    return 'returned';
  }
  return isOverdue(loan, now) ? 'overdue' : 'current';
}

export interface DueSummary {
  overdueCopies: number;
  nextDueAt: Date | null;
}

/**
 * Summarises the active loans of one book, given their due dates: how many
 * are overdue, and the earliest due date among those that are not (null when
 * there is none). Each active loan holds one copy, so the count is of copies.
 */
export function summarizeActiveLoans(dueDates: Date[], now: Date): DueSummary {
  let overdueCopies = 0;
  let nextDueAt: Date | null = null;
  for (const dueAt of dueDates) {
    if (isOverdue({ dueAt, returnedAt: null }, now)) {
      overdueCopies++;
    } else if (nextDueAt === null || dueAt.getTime() < nextDueAt.getTime()) {
      nextDueAt = dueAt;
    }
  }
  return { overdueCopies, nextDueAt };
}

/** The error codes of the four rules that refuse a loan. */
export type BorrowRejection = Extract<
  ErrorCode,
  | 'member_has_book'
  | 'member_has_overdue_loan'
  | 'no_free_copy'
  | 'loan_limit_reached'
>;

export interface BorrowCheck {
  hasFreeCopy: boolean;
  memberHasBook: boolean;
  memberHasOverdueLoan: boolean;
  activeLoansCount: number;
}

/**
 * Returns the code of the reason why the loan is not allowed, or null if it
 * is allowed.
 * The order of the refusals is: the member already has this book, the member
 * has an overdue loan, no free copy, the loan limit. A member who already
 * holds the book is told so before anything else, because that is the more
 * useful answer when they hold the last copy. An overdue loan comes next,
 * because it blocks every borrow and the member must fix it first, whatever
 * the state of this book.
 */
export function getBorrowRejection({
  hasFreeCopy,
  memberHasBook,
  memberHasOverdueLoan,
  activeLoansCount,
}: BorrowCheck): BorrowRejection | null {
  if (memberHasBook) {
    return 'member_has_book';
  }
  if (memberHasOverdueLoan) {
    return 'member_has_overdue_loan';
  }
  if (!hasFreeCopy) {
    return 'no_free_copy';
  }
  if (activeLoansCount >= MAX_ACTIVE_LOANS) {
    return 'loan_limit_reached';
  }
  return null;
}
