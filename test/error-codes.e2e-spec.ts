import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { Clock } from '../src/common/clock.js';
import { setupApp } from '../src/setup-app.js';
import {
  AUTHOR_MAX_LENGTH,
  MIN_PUBLISHED_YEAR,
  TITLE_MAX_LENGTH,
} from '../src/books/dto/create-book.dto.js';
import { BOOK_SORT_FIELDS } from '../src/books/dto/find-books-query.dto.js';
import { MAX_LIMIT, MAX_PAGE, MIN_PAGE } from '../src/common/pagination.dto.js';
import {
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
} from '../src/common/search-query.dto.js';
import { LOAN_STATUSES, MAX_ACTIVE_LOANS } from '../src/loans/loan-rules.js';

// What the body parser says about `{"isbn":`, whatever the Node version.
const MALFORMED_JSON_MESSAGE = expect.stringContaining('JSON');

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

const REASONS = { 400: 'Bad Request', 404: 'Not Found', 409: 'Conflict' };

interface Case {
  name: string;
  // Sets up what the request needs, sends it and returns the response.
  run: () => PromiseLike<request.Response>;
  status: keyof typeof REASONS;
  errorCode: string;
  details: object;
  message: string | string[];
}

describe('Error codes (e2e)', () => {
  let app: INestApplication<App>;
  let http: ReturnType<typeof request>;

  // Real time unless a case sets `fakeNow`.
  let fakeNow: Date | null = null;
  const fakeClock: Clock = { now: () => fakeNow ?? new Date() };

  async function resetState() {
    fakeNow = null;
    await app
      .get(DataSource)
      .query('TRUNCATE loans, copies, members, books CASCADE');
  }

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

  beforeEach(resetState);

  afterAll(async () => {
    await app.close();
  });

  const ISBN = '9780141439518';
  const OTHER_ISBN = '9780441172719';

  async function createBook(isbn = ISBN): Promise<string> {
    const res = await http
      .post('/books')
      .send({ isbn, title: 'Test book', author: 'Test author' })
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

  const borrow = (bookId: string, memberId: string) =>
    http.post('/loans').send({ bookId, memberId });

  // Every 404 and 409 the API returns, with the data a client needs.
  const refusals: Case[] = [
    {
      name: 'GET /books/:id',
      run: () => http.get(`/books/${UNKNOWN_ID}`),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'PATCH /books/:id',
      run: () => http.patch(`/books/${UNKNOWN_ID}`).send({ title: 'New' }),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'DELETE /books/:id',
      run: () => http.delete(`/books/${UNKNOWN_ID}`),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'GET /books/:id/copies',
      run: () => http.get(`/books/${UNKNOWN_ID}/copies`),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'POST /books/:id/copies',
      run: () => http.post(`/books/${UNKNOWN_ID}/copies`),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'POST /loans',
      run: async () => borrow(UNKNOWN_ID, await createMember()),
      status: 404,
      errorCode: 'book_not_found',
      details: { bookId: UNKNOWN_ID },
      message: `Book ${UNKNOWN_ID} not found`,
    },
    {
      name: 'GET /members/:id',
      run: () => http.get(`/members/${UNKNOWN_ID}`),
      status: 404,
      errorCode: 'member_not_found',
      details: { memberId: UNKNOWN_ID },
      message: `Member ${UNKNOWN_ID} not found`,
    },
    {
      name: 'GET /members/:id/loans',
      run: () => http.get(`/members/${UNKNOWN_ID}/loans`),
      status: 404,
      errorCode: 'member_not_found',
      details: { memberId: UNKNOWN_ID },
      message: `Member ${UNKNOWN_ID} not found`,
    },
    {
      name: 'POST /loans',
      run: async () => borrow(await createBook(), UNKNOWN_ID),
      status: 404,
      errorCode: 'member_not_found',
      details: { memberId: UNKNOWN_ID },
      message: `Member ${UNKNOWN_ID} not found`,
    },
    {
      name: 'GET /loans/:id',
      run: () => http.get(`/loans/${UNKNOWN_ID}`),
      status: 404,
      errorCode: 'loan_not_found',
      details: { loanId: UNKNOWN_ID },
      message: `Loan ${UNKNOWN_ID} not found`,
    },
    {
      name: 'POST /loans/:id/return',
      run: () => http.post(`/loans/${UNKNOWN_ID}/return`),
      status: 404,
      errorCode: 'loan_not_found',
      details: { loanId: UNKNOWN_ID },
      message: `Loan ${UNKNOWN_ID} not found`,
    },
    {
      name: 'GET /no-such-route',
      run: () => http.get('/no-such-route'),
      status: 404,
      errorCode: 'route_not_found',
      details: {},
      message: 'Cannot GET /no-such-route',
    },
    {
      name: 'POST /books',
      run: async () => {
        await createBook();
        return http
          .post('/books')
          .send({ isbn: ISBN, title: 'Other', author: 'Other' });
      },
      status: 409,
      errorCode: 'isbn_taken',
      details: { isbn: ISBN },
      message: `A book with ISBN ${ISBN} already exists`,
    },
    {
      name: 'PATCH /books/:id',
      run: async () => {
        await createBook(OTHER_ISBN);
        const bookId = await createBook();
        return http.patch(`/books/${bookId}`).send({ isbn: OTHER_ISBN });
      },
      status: 409,
      errorCode: 'isbn_taken',
      details: { isbn: OTHER_ISBN },
      message: `A book with ISBN ${OTHER_ISBN} already exists`,
    },
    {
      name: 'POST /members',
      run: async () => {
        await createMember();
        return http
          .post('/members')
          .send({ name: 'Other', email: 'reader@example.com' });
      },
      status: 409,
      errorCode: 'email_taken',
      details: { email: 'reader@example.com' },
      message: 'A member with email reader@example.com already exists',
    },
    {
      name: 'DELETE /books/:id',
      run: async () => {
        const bookId = await createBook();
        await borrow(bookId, await createMember()).expect(201);
        return http.delete(`/books/${bookId}`);
      },
      status: 409,
      errorCode: 'book_has_loans',
      details: {},
      message: 'Cannot delete a book that has loan history',
    },
    {
      name: 'POST /loans (the member has the book)',
      run: async () => {
        const bookId = await createBook();
        const memberId = await createMember();
        await borrow(bookId, memberId).expect(201);
        return borrow(bookId, memberId);
      },
      status: 409,
      errorCode: 'member_has_book',
      details: {},
      message: 'Member already has a copy of this book',
    },
    {
      name: 'POST /loans (the member has an overdue loan)',
      run: async () => {
        const memberId = await createMember();
        fakeNow = new Date('2026-01-01T10:00:00.000Z');
        await borrow(await createBook(), memberId).expect(201);
        fakeNow = null;
        return borrow(await createBook(OTHER_ISBN), memberId);
      },
      status: 409,
      errorCode: 'member_has_overdue_loan',
      details: {},
      message: 'Member has an overdue loan',
    },
    {
      name: 'POST /loans (no free copy)',
      run: async () => {
        const bookId = await createBook();
        await borrow(bookId, await createMember('first@example.com')).expect(
          201,
        );
        return borrow(bookId, await createMember('second@example.com'));
      },
      status: 409,
      errorCode: 'no_free_copy',
      details: {},
      message: 'No copy of this book is available',
    },
    {
      name: 'POST /loans (the loan limit)',
      run: async () => {
        const memberId = await createMember();
        for (let i = 0; i < MAX_ACTIVE_LOANS; i++) {
          const isbn = `978000000${String(i).padStart(4, '0')}`;
          await borrow(await createBook(isbn), memberId).expect(201);
        }
        return borrow(await createBook(OTHER_ISBN), memberId);
      },
      status: 409,
      errorCode: 'loan_limit_reached',
      details: { limit: MAX_ACTIVE_LOANS },
      message: `Member already has ${MAX_ACTIVE_LOANS} active loans`,
    },
    {
      name: 'POST /loans/:id/return',
      run: async () => {
        const loan = await borrow(
          await createBook(),
          await createMember(),
        ).expect(201);
        await http.post(`/loans/${loan.body.id}/return`).expect(200);
        return http.post(`/loans/${loan.body.id}/return`);
      },
      status: 409,
      errorCode: 'loan_already_returned',
      details: {},
      message: 'Loan has already been returned',
    },
  ];

  const badBook = { isbn: ISBN, title: 'Title', author: 'Author' };
  const validationFailed = 'Validation failed (uuid is expected)';

  // Every 400, one request for each validation rule.
  const badRequests: Case[] = [
    {
      name: 'a body that is not JSON',
      run: () =>
        http
          .post('/books')
          .set('Content-Type', 'application/json')
          .send('{"isbn":'),
      status: 400,
      errorCode: 'malformed_request',
      details: {},
      message: MALFORMED_JSON_MESSAGE,
    },
    {
      name: 'missing values',
      run: () => http.post('/books').send({}),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'isbn', rule: 'required' },
          { field: 'title', rule: 'required' },
          { field: 'author', rule: 'required' },
        ],
      },
      message: [
        'isbn must be a valid ISBN-10 or ISBN-13 (digits only)',
        'title must be shorter than or equal to 300 characters',
        'title should not be empty',
        'title must be a string',
        'author must be shorter than or equal to 200 characters',
        'author should not be empty',
        'author must be a string',
      ],
    },
    {
      name: 'an empty string',
      run: () =>
        http.post('/members').send({ name: '', email: 'reader@example.com' }),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'name', rule: 'required' }] },
      message: ['name should not be empty'],
    },
    {
      name: 'values of the wrong type',
      run: () =>
        http
          .post('/books')
          .send({ isbn: 123, title: 5, author: ['x'], publishedYear: '1965' }),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'isbn', rule: 'wrong_type' },
          { field: 'title', rule: 'wrong_type' },
          { field: 'author', rule: 'wrong_type' },
          { field: 'publishedYear', rule: 'wrong_type' },
        ],
      },
      message: [
        'isbn must be a valid ISBN-10 or ISBN-13 (digits only)',
        'title must be shorter than or equal to 300 characters',
        'title must be a string',
        'author must be shorter than or equal to 200 characters',
        'author must be a string',
        'publishedYear must not be greater than 2100',
        'publishedYear must not be less than 1450',
        'publishedYear must be an integer number',
      ],
    },
    {
      name: 'a number that is not a whole number',
      run: () => http.get('/books?page=1.5'),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'page', rule: 'wrong_type' }] },
      message: ['page must be an integer number'],
    },
    {
      name: 'a repeated query parameter',
      run: () => http.get('/members?search=a&search=b'),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'search', rule: 'wrong_type' }] },
      message: [
        'search must be shorter than or equal to 100 characters',
        'search must be longer than or equal to 1 characters',
        'search must be a string',
      ],
    },
    {
      name: 'values in the wrong format',
      run: () =>
        http.post('/members').send({ name: 'Reader', email: 'not-an-email' }),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'email', rule: 'invalid_format' }] },
      message: ['email must be an email'],
    },
    {
      name: 'an ISBN in the wrong format',
      run: () => http.post('/books').send({ ...badBook, isbn: '123' }),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'isbn', rule: 'invalid_format' }] },
      message: ['isbn must be a valid ISBN-10 or ISBN-13 (digits only)'],
    },
    {
      name: 'an id in the body that is not a UUID',
      run: () =>
        http.post('/loans').send({ bookId: 'x', memberId: UNKNOWN_ID }),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'bookId', rule: 'invalid_format' }] },
      message: ['bookId must be a UUID'],
    },
    {
      name: 'an id in the path that is not a UUID',
      run: () => http.get('/books/not-a-uuid'),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'id', rule: 'invalid_format' }] },
      message: validationFailed,
    },
    {
      name: 'an id in the path of a nested route',
      run: () => http.get('/members/not-a-uuid/loans'),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'id', rule: 'invalid_format' }] },
      message: validationFailed,
    },
    {
      name: 'a text that is too short',
      run: () => http.get('/members?search='),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'search', rule: 'too_short', min: SEARCH_MIN_LENGTH },
        ],
      },
      message: ['search must be longer than or equal to 1 characters'],
    },
    {
      name: 'a text that is too long',
      run: () =>
        http
          .post('/books')
          .send({ ...badBook, title: 'a'.repeat(TITLE_MAX_LENGTH + 1) }),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [{ field: 'title', rule: 'too_long', max: TITLE_MAX_LENGTH }],
      },
      message: ['title must be shorter than or equal to 300 characters'],
    },
    {
      name: 'a search that is too long',
      run: () => http.get(`/books?search=${'a'.repeat(SEARCH_MAX_LENGTH + 1)}`),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [{ field: 'search', rule: 'too_long', max: SEARCH_MAX_LENGTH }],
      },
      message: ['search must be shorter than or equal to 100 characters'],
    },
    {
      name: 'a number that is too small',
      run: () => http.get('/books?page=0'),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [{ field: 'page', rule: 'too_small', min: MIN_PAGE }],
      },
      message: ['page must not be less than 1'],
    },
    {
      name: 'a year that is too small',
      run: () =>
        http
          .post('/books')
          .send({ ...badBook, publishedYear: MIN_PUBLISHED_YEAR - 1 }),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          {
            field: 'publishedYear',
            rule: 'too_small',
            min: MIN_PUBLISHED_YEAR,
          },
        ],
      },
      message: ['publishedYear must not be less than 1450'],
    },
    {
      name: 'a limit that is too large',
      run: () => http.get(`/books?limit=${MAX_LIMIT + 1}`),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [{ field: 'limit', rule: 'too_large', max: MAX_LIMIT }],
      },
      message: ['limit must not be greater than 100'],
    },
    {
      name: 'a page that is too large',
      run: () => http.get(`/members?page=${MAX_PAGE + 1}`),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [{ field: 'page', rule: 'too_large', max: MAX_PAGE }],
      },
      message: ['page must not be greater than 1000000'],
    },
    {
      name: 'a value that is not allowed',
      run: () => http.get('/books?sort=isbn'),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'sort', rule: 'not_allowed', allowed: BOOK_SORT_FIELDS },
        ],
      },
      message: [
        'sort must be one of the following values: title, author, publishedYear',
      ],
    },
    {
      name: 'a loan status that is not allowed',
      run: () => http.get(`/members/${UNKNOWN_ID}/loans?status=late`),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'status', rule: 'not_allowed', allowed: LOAN_STATUSES },
        ],
      },
      message: [
        'status must be one of the following values: current, overdue, returned',
      ],
    },
    {
      name: 'a field in the body that does not exist',
      run: () =>
        http
          .post('/members')
          .send({ name: 'Reader', email: 'reader@example.com', extra: 1 }),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'extra', rule: 'unknown_field' }] },
      message: ['property extra should not exist'],
    },
    {
      name: 'a query parameter that does not exist',
      run: () => http.get('/books?name=dune'),
      status: 400,
      errorCode: 'validation_failed',
      details: { fields: [{ field: 'name', rule: 'unknown_field' }] },
      message: ['property name should not exist'],
    },
    {
      name: 'several fields at once',
      run: () =>
        http.post('/books').send({
          isbn: '123',
          title: '',
          author: 'a'.repeat(AUTHOR_MAX_LENGTH + 1),
        }),
      status: 400,
      errorCode: 'validation_failed',
      details: {
        fields: [
          { field: 'isbn', rule: 'invalid_format' },
          { field: 'title', rule: 'required' },
          { field: 'author', rule: 'too_long', max: AUTHOR_MAX_LENGTH },
        ],
      },
      message: [
        'isbn must be a valid ISBN-10 or ISBN-13 (digits only)',
        'title should not be empty',
        'author must be shorter than or equal to 200 characters',
      ],
    },
  ];

  describe('404 and 409', () => {
    it.each(refusals)(
      '$errorCode: $status on $name',
      async ({ run, status, errorCode, details }) => {
        const res = await run();
        expect(res.status).toBe(status);
        expect(res.body).toMatchObject({ errorCode, details });
      },
    );
  });

  describe('400', () => {
    it.each(badRequests)(
      '$errorCode for $name',
      async ({ run, status, errorCode, details }) => {
        const res = await run();
        expect(res.status).toBe(status);
        expect(res.body.errorCode).toBe(errorCode);
        expect(res.body.details).toEqual(details);
      },
    );

    it('reports a body that is not an object as wrong_type on "body"', async () => {
      const bookId = await createBook();
      const res = await http.patch(`/books/${bookId}`).send([]);
      expect(res.status).toBe(400);
      expect(res.body.errorCode).toBe('validation_failed');
      expect(res.body.details).toEqual({
        fields: [{ field: 'body', rule: 'wrong_type' }],
      });
    });

    it('returns malformed_request for an address that cannot be decoded', async () => {
      const res = await http.get('/books/%E0');
      expect(res.status).toBe(400);
      expect(res.body.errorCode).toBe('malformed_request');
      expect(res.body.details).toEqual({});
    });
  });

  describe('PATCH /books/:id with null', () => {
    it.each(['isbn', 'title', 'author'])(
      'refuses null for %s as required',
      async (field) => {
        const bookId = await createBook();
        const res = await http
          .patch(`/books/${bookId}`)
          .send({ [field]: null });
        expect(res.status).toBe(400);
        expect(res.body.errorCode).toBe('validation_failed');
        expect(res.body.details).toEqual({
          fields: [{ field, rule: 'required' }],
        });
      },
    );

    it('clears publishedYear when it is null', async () => {
      const created = await http
        .post('/books')
        .send({ ...badBook, publishedYear: 1965 })
        .expect(201);
      const res = await http
        .patch(`/books/${created.body.id}`)
        .send({ publishedYear: null });
      expect(res.status).toBe(200);
      expect(res.body.publishedYear).toBeNull();
    });
  });

  it('keeps the status, the reason and the English message of every refusal', async () => {
    for (const { run, status, message } of [...refusals, ...badRequests]) {
      await resetState();
      const res = await run();
      expect(res.status).toBe(status);
      expect(res.body).toMatchObject({
        statusCode: status,
        error: REASONS[status],
        message,
      });
    }
  });
});
