import {
  calculateDueDate,
  getBorrowRejection,
  MAX_ACTIVE_LOANS,
} from './loan-rules.js';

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
