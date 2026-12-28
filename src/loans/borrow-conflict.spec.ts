import { getBorrowConflictCode } from './borrow-conflict.js';

describe('getBorrowConflictCode', () => {
  it('maps the one-active-loan-per-copy index to no_free_copy', () => {
    expect(getBorrowConflictCode('loans_one_active_per_copy')).toBe(
      'no_free_copy',
    );
  });

  it('maps the one-active-loan-per-member-and-book index to member_has_book', () => {
    expect(getBorrowConflictCode('loans_one_active_per_member_and_book')).toBe(
      'member_has_book',
    );
  });

  it('returns null for any other constraint', () => {
    expect(getBorrowConflictCode('books_isbn_key')).toBeNull();
    expect(getBorrowConflictCode(undefined)).toBeNull();
  });
});
