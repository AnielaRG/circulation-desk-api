import {
  calculateDueDate,
  getBorrowRejection,
  getLoanStatus,
  isOverdue,
  MAX_ACTIVE_LOANS,
  summarizeActiveLoans,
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

describe('summarizeActiveLoans', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  const past = new Date('2026-12-10T10:00:00Z');
  const soon = new Date('2026-12-22T10:00:00Z');
  const later = new Date('2026-12-30T10:00:00Z');

  it('gives 0 and null when there are no loans', () => {
    expect(summarizeActiveLoans([], now)).toEqual({
      overdueCopies: 0,
      nextDueAt: null,
    });
  });

  it('gives its due date for one current loan', () => {
    expect(summarizeActiveLoans([soon], now)).toEqual({
      overdueCopies: 0,
      nextDueAt: soon,
    });
  });

  it('counts one overdue loan and gives no next date', () => {
    expect(summarizeActiveLoans([past], now)).toEqual({
      overdueCopies: 1,
      nextDueAt: null,
    });
  });

  it('counts the overdue loans and ignores them for the next date', () => {
    expect(summarizeActiveLoans([past, later, past, soon], now)).toEqual({
      overdueCopies: 2,
      nextDueAt: soon,
    });
  });

  it('gives the earlier of two current loans, in any order', () => {
    expect(summarizeActiveLoans([later, soon], now).nextDueAt).toEqual(soon);
    expect(summarizeActiveLoans([soon, later], now).nextDueAt).toEqual(soon);
  });

  it('gives a null next date when every loan is overdue', () => {
    expect(summarizeActiveLoans([past, past], now)).toEqual({
      overdueCopies: 2,
      nextDueAt: null,
    });
  });

  it('treats a loan exactly at its due moment as current', () => {
    expect(summarizeActiveLoans([dueAt], dueAt)).toEqual({
      overdueCopies: 0,
      nextDueAt: dueAt,
    });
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
  const allowed = {
    hasFreeCopy: true,
    memberHasBook: false,
    memberHasOverdueLoan: false,
    activeLoansCount: 0,
  };

  it('allows a loan when a copy is free and the member is under the limit', () => {
    expect(getBorrowRejection(allowed)).toBeNull();
    expect(
      getBorrowRejection({
        ...allowed,
        activeLoansCount: MAX_ACTIVE_LOANS - 1,
      }),
    ).toBeNull();
  });

  it('rejects a book with no free copy', () => {
    expect(getBorrowRejection({ ...allowed, hasFreeCopy: false })).toBe(
      'No copy of this book is available',
    );
  });

  it('rejects a member who already holds a copy of the book', () => {
    expect(getBorrowRejection({ ...allowed, memberHasBook: true })).toBe(
      'Member already has a copy of this book',
    );
  });

  it('reports a member who holds the book before a missing copy', () => {
    expect(
      getBorrowRejection({
        ...allowed,
        hasFreeCopy: false,
        memberHasBook: true,
      }),
    ).toBe('Member already has a copy of this book');
  });

  it('rejects a member who has an overdue loan', () => {
    expect(getBorrowRejection({ ...allowed, memberHasOverdueLoan: true })).toBe(
      'Member has an overdue loan',
    );
  });

  it('reports a member who holds the book before an overdue loan', () => {
    expect(
      getBorrowRejection({
        ...allowed,
        memberHasBook: true,
        memberHasOverdueLoan: true,
      }),
    ).toBe('Member already has a copy of this book');
  });

  it('reports an overdue loan before a missing copy', () => {
    expect(
      getBorrowRejection({
        ...allowed,
        hasFreeCopy: false,
        memberHasOverdueLoan: true,
      }),
    ).toBe('Member has an overdue loan');
  });

  it('reports an overdue loan before the loan limit', () => {
    expect(
      getBorrowRejection({
        ...allowed,
        memberHasOverdueLoan: true,
        activeLoansCount: MAX_ACTIVE_LOANS,
      }),
    ).toBe('Member has an overdue loan');
  });

  it('rejects a member who reached the limit', () => {
    expect(
      getBorrowRejection({ ...allowed, activeLoansCount: MAX_ACTIVE_LOANS }),
    ).toBe('Member already has 3 active loans');
  });
});
