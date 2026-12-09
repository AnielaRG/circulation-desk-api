import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/setup-app.js';
import { MAX_ACTIVE_LOANS } from '../src/loans/loan-rules.js';

describe('Library API (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    http = request(app.getHttpServer());
  });

  beforeEach(async () => {
    await app.get(DataSource).query('TRUNCATE loans, members, books CASCADE');
  });

  afterAll(async () => {
    await app.close();
  });

  let isbnCounter = 0;
  async function createBook(): Promise<string> {
    isbnCounter++;
    const res = await http.post('/books').send({
      isbn: `978000000${String(isbnCounter).padStart(4, '0')}`,
      title: 'Test book',
      author: 'Test author',
    });
    expect(201);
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
});
