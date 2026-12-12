import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { Clock } from '../src/common/clock.js';
import { setupApp } from '../src/setup-app.js';
import { MAX_ACTIVE_LOANS } from '../src/loans/loan-rules.js';

describe('Library API (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;

  // Real time unless a test sets `fakeNow`; reset before every test.
  let fakeNow: Date | null = null;
  const fakeClock: Clock = { now: () => fakeNow ?? new Date() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(Clock)
      .useValue(fakeClock)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    http = request(app.getHttpServer());
  });

  beforeEach(async () => {
    fakeNow = null;
    await app.get(DataSource).query('TRUNCATE loans, members, books CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  let isbnCounter = 0;
  async function createBook(): Promise<string> {
    isbnCounter++;
    const res = await http
      .post('/books')
      .send({
        isbn: `978000000${String(isbnCounter).padStart(4, '0')}`,
        title: 'Test book',
        author: 'Test author',
      })
      .expect(201);
    return res.body.id;
  }

  async function createMember(email = 'reader@example.com'): Promise<string> {
    const res = await http
      .post('/members')
      .send({ name: 'Reader', email })
      .expect(201);
    return res.body.id;
  }

  describe('books', () => {
    it('creates a book and returns it in the list', async () => {
      const id = await createBook();
      const res = await http.get('/books').expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].id).toBe(id);
    });

    it('rejects invalid input with 400', async () => {
      const res = await http
        .post('/books')
        .send({ isbn: '123', title: '' })
        .expect(400);
      expect(res.body.message).toEqual(
        expect.arrayContaining(['title should not be empty']),
      );
    });

    it('returns 409 for a duplicate ISBN', async () => {
      const book = {
        isbn: '9780141439518',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
      };
      await http.post('/books').send(book).expect(201);
      await http.post('/books').send(book).expect(409);
    });

    it('returns 404 for an unknown book', async () => {
      await http.get('/books/00000000-0000-4000-8000-000000000000').expect(404);
    });
  });
  describe('loans', () => {
    it('borrows and returns a book', async () => {
      const bookId = await createBook();
      const memberId = await createMember();

      const loan = await http
        .post('/loans')
        .send({ bookId, memberId })
        .expect(201);
      expect(loan.body.returnedAt).toBeNull();

      const returned = await http
        .post(`/loans/${loan.body.id}/return`)
        .expect(200);
      expect(returned.body.returnedAt).not.toBeNull();

      // After the return, the book can be borrowed again.
      await http.post('/loans').send({ bookId, memberId }).expect(201);
    });

    it('does not lend a book that is already on loan', async () => {
      const bookId = await createBook();
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');

      await http
        .post('/loans')
        .send({ bookId, memberId: firstMemberId })
        .expect(201);
      const res = await http
        .post('/loans')
        .send({ bookId, memberId: secondMemberId })
        .expect(409);
      expect(res.body.message).toBe('Book is already on loan');
    });

    it('limits a member to MAX_ACTIVE_LOANS active loans', async () => {
      const memberId = await createMember();
      for (let i = 0; i < MAX_ACTIVE_LOANS; i++) {
        await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(201);
      }
      const res = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId })
        .expect(409);
      expect(res.body.message).toBe(
        `Member already has ${MAX_ACTIVE_LOANS} active loans`,
      );
    });

    it('lends a book only once when two requests arrive at the same time', async () => {
      const bookId = await createBook();
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');

      const results = await Promise.all([
        http.post('/loans').send({ bookId, memberId: firstMemberId }),
        http.post('/loans').send({ bookId, memberId: secondMemberId }),
      ]);
      const statuses = results
        .map((result) => result.status)
        .sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
    });

    it('has database guarantee: one active loan per book', async () => {
      const bookId = await createBook();
      const memberId = await createMember();
      const insert = `INSERT INTO loans (book_id, member_id, loaned_at, due_at)
        VALUES ($1, $2, now(), now() + interval '14 days')`;

      const db = app.get(DataSource);

      await db.query(insert, [bookId, memberId]);
      await expect(db.query(insert, [bookId, memberId])).rejects.toThrow(
        /loans_one_active_per_book/,
      );
    });

    it('returns 409 when a loan is returned twice', async () => {
      const loan = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId: await createMember() })
        .expect(201);

      await http.post(`/loans/${loan.body.id}/return`).expect(200);

      const res = await http.post(`/loans/${loan.body.id}/return`).expect(409);
      expect(res.body.message).toBe(`Loan has already been returned`);
    });

    it('does not delete a book with loan history', async () => {
      const bookId = await createBook();
      await http
        .post('/loans')
        .send({ bookId, memberId: await createMember() })
        .expect(201);
      await http.delete(`/books/${bookId}`).expect(409);
    });
  });

  describe('member loans', () => {
    const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

    async function borrow(memberId: string) {
      const res = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId })
        .expect(201);
      return res.body as { id: string; dueAt: string };
    }

    async function listLoans(memberId: string, query = '') {
      const res = await http
        .get(`/members/${memberId}/loans${query}`)
        .expect(200);
      return res.body as {
        items: { id: string; status: string; book: unknown }[];
        total: number;
        page: number;
        limit: number;
      };
    }

    // Goes around the API: borrow still uses new Date() until T-035, so
    // fixed loaned_at values can only be set directly in the database.
    const setLoanedAt = (loanId: string, loanedAt: string) =>
      app
        .get(DataSource)
        .query('UPDATE loans SET loaned_at = $1 WHERE id = $2', [
          loanedAt,
          loanId,
        ]);

    const ids = (body: { items: { id: string }[] }) =>
      body.items.map((item) => item.id);

    it('returns 404 for an unknown member', async () => {
      const res = await http.get(`/members/${UNKNOWN_ID}/loans`).expect(404);
      expect(res.body.message).toBe(`Member ${UNKNOWN_ID} not found`);
    });

    it('returns 400 for an invalid member id', async () => {
      await http.get('/members/not-a-uuid/loans').expect(400);
    });

    it('returns 400 for an invalid status', async () => {
      const memberId = await createMember();
      for (const query of [
        '?status=late',
        '?status=',
        '?status=current&status=overdue',
      ]) {
        await http.get(`/members/${memberId}/loans${query}`).expect(400);
      }
    });

    it('returns an empty page for a member without loans', async () => {
      const memberId = await createMember();
      expect(await listLoans(memberId)).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
      });
    });

    it('lists all loans with their status when status is omitted', async () => {
      const memberId = await createMember();
      const returned = await borrow(memberId);
      const open = await borrow(memberId);
      await http.post(`/loans/${returned.id}/return`).expect(200);

      const body = await listLoans(memberId);
      expect(body.total).toBe(2);
      expect(
        Object.fromEntries(body.items.map((item) => [item.id, item.status])),
      ).toEqual({ [returned.id]: 'returned', [open.id]: 'current' });
    });

    it('includes the book of each loan', async () => {
      const memberId = await createMember();
      const loan = await borrow(memberId);
      const fromLoan = await http.get(`/loans/${loan.id}`).expect(200);

      const body = await listLoans(memberId);
      expect(body.items[0].book).toEqual({
        id: fromLoan.body.bookId,
        title: 'Test book',
        author: 'Test author',
      });
    });

    it('filters current loans', async () => {
      const memberId = await createMember();
      const returned = await borrow(memberId);
      const open = await borrow(memberId);
      await http.post(`/loans/${returned.id}/return`).expect(200);

      const body = await listLoans(memberId, '?status=current');
      expect(ids(body)).toEqual([open.id]);
      expect(body.total).toBe(1);
    });

    it('filters overdue loans', async () => {
      const memberId = await createMember();
      const returned = await borrow(memberId);
      const open = await borrow(memberId);
      await http.post(`/loans/${returned.id}/return`).expect(200);

      fakeNow = new Date(Date.now() + 15 * 86_400_000);
      const body = await listLoans(memberId, '?status=overdue');
      expect(ids(body)).toEqual([open.id]);
      expect(body.items[0].status).toBe('overdue');

      const returnedBody = await listLoans(memberId, '?status=returned');
      expect(ids(returnedBody)).toEqual([returned.id]);
      expect(returnedBody.items[0].status).toBe('returned');

      const all = await listLoans(memberId);
      expect(
        Object.fromEntries(all.items.map((item) => [item.id, item.status])),
      ).toEqual({ [returned.id]: 'returned', [open.id]: 'overdue' });
    });

    it('filters returned loans', async () => {
      const memberId = await createMember();
      const returned = await borrow(memberId);
      await borrow(memberId);
      await http.post(`/loans/${returned.id}/return`).expect(200);

      const body = await listLoans(memberId, '?status=returned');
      expect(ids(body)).toEqual([returned.id]);
      expect(body.items[0].status).toBe('returned');
    });

    it('treats a loan as current at the due moment and overdue one second later', async () => {
      const memberId = await createMember();
      const loan = await borrow(memberId);
      const dueAt = new Date(loan.dueAt);

      fakeNow = dueAt;
      const atDue = await listLoans(memberId, '?status=current');
      expect(ids(atDue)).toEqual([loan.id]);
      expect(atDue.items[0].status).toBe('current');
      expect((await listLoans(memberId, '?status=overdue')).total).toBe(0);

      fakeNow = new Date(dueAt.getTime() + 1000);
      const after = await listLoans(memberId, '?status=overdue');
      expect(ids(after)).toEqual([loan.id]);
      expect(after.items[0].status).toBe('overdue');
      expect((await listLoans(memberId, '?status=current')).total).toBe(0);
    });

    it("does not list another member's loans", async () => {
      const memberId = await createMember('first@example.com');
      const otherId = await createMember('second@example.com');
      const mine = await borrow(memberId);
      await borrow(otherId);

      const body = await listLoans(memberId);
      expect(ids(body)).toEqual([mine.id]);
      expect(body.total).toBe(1);
    });

    it('paginates loans, newest first', async () => {
      const memberId = await createMember();
      const first = await borrow(memberId);
      const second = await borrow(memberId);
      const third = await borrow(memberId);
      await setLoanedAt(first.id, '2030-01-01T00:00:00Z');
      await setLoanedAt(second.id, '2030-01-02T00:00:00Z');
      await setLoanedAt(third.id, '2030-01-03T00:00:00Z');

      const page1 = await listLoans(memberId, '?limit=2');
      expect(ids(page1)).toEqual([third.id, second.id]);
      expect(page1.total).toBe(3);

      const page2 = await listLoans(memberId, '?limit=2&page=2');
      expect(ids(page2)).toEqual([first.id]);
      expect(page2).toMatchObject({ total: 3, page: 2, limit: 2 });
    });

    it('orders loans with the same loaned_at by id, descending', async () => {
      const memberId = await createMember();
      const loans = [
        await borrow(memberId),
        await borrow(memberId),
        await borrow(memberId),
      ];
      for (const loan of loans) {
        await setLoanedAt(loan.id, '2030-01-01T00:00:00Z');
      }

      // Postgres compares uuids byte-wise, same as lowercase hex strings.
      const expected = loans
        .map((loan) => loan.id)
        .sort((a, b) => (a < b ? 1 : -1));
      expect(ids(await listLoans(memberId))).toEqual(expected);
    });
  });
});
