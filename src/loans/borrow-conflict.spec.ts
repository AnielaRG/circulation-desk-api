import { getBorrowConflictMessage } from './borrow-conflict.js';

describe('getBorrowConflictMessage', () => {
  it('maps the one-active-loan-per-copy index to the no-free-copy message', () => {
    expect(getBorrowConflictMessage('loans_one_active_per_copy')).toBe(
      'No copy of this book is available',
    );
  });

  it('maps the one-active-loan-per-member-and-book index to the already-holds message', () => {
    expect(
      getBorrowConflictMessage('loans_one_active_per_member_and_book'),
    ).toBe('Member already has a copy of this book');
  });

  it('returns null for any other constraint', () => {
    expect(getBorrowConflictMessage('books_isbn_key')).toBeNull();
    expect(getBorrowConflictMessage(undefined)).toBeNull();
  });
});
