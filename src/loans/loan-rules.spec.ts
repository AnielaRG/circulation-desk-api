import {
  calculateDueDate,
  getBorrowRejection,
  getLoanStatus,
  isOverdue,
  MAX_ACTIVE_LOANS,
} from './loan-rules.js';

const dueAt = new Date('2026-12-15T10:00:00Z');
const secondBefore = new Date(dueAt.getTime() - 1000);
const secondAfter = new Date(dueAt.getTime() + 1000);

describe('isOverdue', () => {
  it('is false one second before the due date', () => {
    expect(isOverdue({ dueAt, returnedAt: null }, secondBefore)).toBe(false);
  });

  it('is false exactly at the due date', () => {
    expect(isOverdue({ dueAt, returnedAt: null }, dueAt)).toBe(false);
  });

  it('is true one second after the due date', () => {
    expect(isOverdue({ dueAt, returnedAt: null }, secondAfter)).toBe(true);
  });

  it('is false for a loan returned after the due date', () => {
    expect(isOverdue({ dueAt, returnedAt: secondAfter }, secondAfter)).toBe(
      false,
    );
  });
});

describe('getLoanStatus', () => {
  it('is current at the due date', () => {
    expect(getLoanStatus({ dueAt, returnedAt: null }, dueAt)).toBe('current');
  });

  it('is overdue one second after the due date', () => {
    expect(getLoanStatus({ dueAt, returnedAt: null }, secondAfter)).toBe(
      'overdue',
    );
  });

  it('is returned even when it was returned after the due date', () => {
    expect(getLoanStatus({ dueAt, returnedAt: secondAfter }, secondAfter)).toBe(
      'returned',
    );
  });
});

describe('calculateDueDate', () => {
  it('set the due date 14 days after the loan date', () => {
    const loanedAt = new Date('2026-12-01T10:00:00Z');
    expect(calculateDueDate(loanedAt)).toEqual(
      new Date('2026-12-15T10:00:00Z'),
    );
  });
});

describe('getBorrowRejection', () => {
  it('allows a loan when the book is available and the member is under the limit', () => {
    expect(
      getBorrowRejection({ bookOnLoan: false, activeLoansCount: 0 }),
    ).toBeNull();
    expect(
      getBorrowRejection({
        bookOnLoan: false,
        activeLoansCount: MAX_ACTIVE_LOANS - 1,
      }),
    ).toBeNull();
  });

  it('rejects a book that is already on loan', () => {
    expect(getBorrowRejection({ bookOnLoan: true, activeLoansCount: 0 })).toBe(
      'Book is already on loan',
    );
  });

  it('rejects a member who reached the limit', () => {
    expect(
      getBorrowRejection({
        bookOnLoan: false,
        activeLoansCount: MAX_ACTIVE_LOANS,
      }),
    ).toBe('Member already has 3 active loans');
  });
});
