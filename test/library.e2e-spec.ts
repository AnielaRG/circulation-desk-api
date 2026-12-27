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
    await app
      .get(DataSource)
      .query('TRUNCATE loans, copies, members, books CASCADE');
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

  async function addCopy(bookId: string): Promise<string> {
    const res = await http.post(`/books/${bookId}/copies`).expect(201);
    return res.body.id;
  }

  async function copiesOf(bookId: string) {
    const rows: { id: string; inventory_number: string }[] = await app
      .get(DataSource)
      .query(
        'SELECT id, inventory_number FROM copies WHERE book_id = $1 ORDER BY inventory_number',
        [bookId],
      );
    return rows;
  }

  // The sequence is not reset by TRUNCATE, so only the format is known.
  const INVENTORY_NUMBER = /^C-\d{6}$/;

  describe('members', () => {
    // The sequence is not reset by TRUNCATE, so only the format is known.
    const CARD_NUMBER = /^M-\d{6}$/;

    it('gives a new member a card number', async () => {
      const res = await http
        .post('/members')
        .send({ name: 'Reader', email: 'reader@example.com' })
        .expect(201);
      expect(res.body.cardNumber).toMatch(CARD_NUMBER);
    });

    it('returns the card number when getting a member', async () => {
      const created = await http
        .post('/members')
        .send({ name: 'Reader', email: 'reader@example.com' })
        .expect(201);
      const res = await http.get(`/members/${created.body.id}`).expect(200);
      expect(res.body.cardNumber).toBe(created.body.cardNumber);
    });

    it('gives parallel creates different card numbers', async () => {
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map((i) =>
          http
            .post('/members')
            .send({ name: 'Reader', email: `reader${i}@example.com` })
            .expect(201),
        ),
      );
      const numbers = results.map((res) => res.body.cardNumber);
      expect(new Set(numbers).size).toBe(5);
    });

    it('returns 409 for a duplicate email', async () => {
      await createMember('reader@example.com');
      const res = await http
        .post('/members')
        .send({ name: 'Other', email: 'reader@example.com' })
        .expect(409);
      expect(res.body.message).toBe(
        'A member with email reader@example.com already exists',
      );
    });

    it('does not report a card number clash as a duplicate email', async () => {
      const db = app.get(DataSource);
      const created = await http
        .post('/members')
        .send({ name: 'Reader', email: 'reader@example.com' })
        .expect(201);
      const taken = Number(String(created.body.cardNumber).slice(2));
      try {
        // The next number given is the one the first member already has.
        await db.query('SELECT setval($1, $2, false)', [
          'member_card_seq',
          taken,
        ]);
        await http
          .post('/members')
          .send({ name: 'Other', email: 'other@example.com' })
          .expect(500);
      } finally {
        // The failed insert took `taken` again, so the next one is free.
        await db.query('SELECT setval($1, $2)', ['member_card_seq', taken]);
      }
    });

    describe('search', () => {
      let emailCounter = 0;
      async function addMember(name: string) {
        emailCounter++;
        const res = await http
          .post('/members')
          .send({ name, email: `search${emailCounter}@example.com` })
          .expect(201);
        return res.body as { id: string; name: string; cardNumber: string };
      }

      async function namesFor(query: string): Promise<string[]> {
        const res = await http.get(`/members${query}`).expect(200);
        return res.body.items.map((m: { name: string }) => m.name);
      }

      it('lists all members without search', async () => {
        await addMember('Bea');
        await addMember('Adam');
        const res = await http.get('/members').expect(200);
        expect(res.body.total).toBe(2);
        expect(res.body.page).toBe(1);
        expect(res.body.limit).toBe(20);
        expect(await namesFor('')).toEqual(['Adam', 'Bea']);
      });

      it('finds part of a name', async () => {
        await addMember('Anna Nowak');
        await addMember('Jan Kowalski');
        expect(await namesFor('?search=kowa')).toEqual(['Jan Kowalski']);
        expect(await namesFor('?search=now')).toEqual(['Anna Nowak']);
      });

      it('ignores case', async () => {
        await addMember('Anna Nowak');
        expect(await namesFor('?search=ANNA')).toEqual(['Anna Nowak']);
        expect(await namesFor('?search=nowak')).toEqual(['Anna Nowak']);
      });

      it('ignores accents, including ł', async () => {
        await addMember('Łukasz Wiśniewski');
        await addMember('Jan Kowalski');
        expect(await namesFor('?search=lukasz')).toEqual(['Łukasz Wiśniewski']);
        expect(await namesFor('?search=wisniewski')).toEqual([
          'Łukasz Wiśniewski',
        ]);
        expect(await namesFor('?search=ŁUKASZ')).toEqual(['Łukasz Wiśniewski']);
        expect(await namesFor(`?search=${encodeURIComponent('wiśn')}`)).toEqual(
          ['Łukasz Wiśniewski'],
        );
      });

      it('finds words in any order', async () => {
        await addMember('Anna Nowak');
        expect(await namesFor('?search=nowak%20anna')).toEqual(['Anna Nowak']);
        expect(await namesFor('?search=%20%20nowak%20%20%20anna%20')).toEqual([
          'Anna Nowak',
        ]);
      });

      it('finds nothing when a word is missing', async () => {
        await addMember('Anna Nowak');
        expect(await namesFor('?search=anna%20kowalska')).toEqual([]);
      });

      it('treats %, _, \\ and U+FF05 as plain characters', async () => {
        await addMember('Plain Name');
        await addMember('Fifty% Off');
        await addMember('Snake_Case');
        await addMember('Back\\Slash');
        expect(await namesFor('?search=%25')).toEqual(['Fifty% Off']);
        expect(await namesFor('?search=_')).toEqual(['Snake_Case']);
        expect(await namesFor(`?search=${encodeURIComponent('\\')}`)).toEqual([
          'Back\\Slash',
        ]);
        expect(
          await namesFor(`?search=${encodeURIComponent('\uFF05')}`),
        ).toEqual(['Fifty% Off']);
        expect(await namesFor('?search=P_ain')).toEqual([]);
        expect(await namesFor('?search=P%25n')).toEqual([]);
      });

      it('tells two members with the same name apart by card number', async () => {
        const first = await addMember('Anna Nowak');
        const second = await addMember('Anna Nowak');
        const res = await http.get('/members?search=anna').expect(200);
        expect(res.body.items).toEqual([
          { id: first.id, name: 'Anna Nowak', cardNumber: first.cardNumber },
          { id: second.id, name: 'Anna Nowak', cardNumber: second.cardNumber },
        ]);
        expect(first.cardNumber).not.toBe(second.cardNumber);
      });

      it('returns only id, name and card number, never the email', async () => {
        const created = await addMember('Anna Nowak');
        const res = await http.get('/members').expect(200);
        expect(res.body.items).toEqual([
          {
            id: created.id,
            name: 'Anna Nowak',
            cardNumber: created.cardNumber,
          },
        ]);
        expect(JSON.stringify(res.body)).not.toContain('example.com');
      });

      it('orders by name and then by card number', async () => {
        await addMember('Carl');
        const bea1 = await addMember('Bea');
        await addMember('Adam');
        const bea2 = await addMember('Bea');
        const res = await http.get('/members').expect(200);
        expect(res.body.items.map((m: { name: string }) => m.name)).toEqual([
          'Adam',
          'Bea',
          'Bea',
          'Carl',
        ]);
        expect(res.body.items[1].cardNumber).toBe(bea1.cardNumber);
        expect(res.body.items[2].cardNumber).toBe(bea2.cardNumber);
      });

      it('paginates and counts all matches', async () => {
        for (const name of ['Ann A', 'Ann B', 'Ann C', 'Other']) {
          await addMember(name);
        }
        const res = await http
          .get('/members?search=ann&page=2&limit=2')
          .expect(200);
        expect(res.body.total).toBe(3);
        expect(res.body.page).toBe(2);
        expect(res.body.limit).toBe(2);
        expect(res.body.items.map((m: { name: string }) => m.name)).toEqual([
          'Ann C',
        ]);
      });

      it('returns an empty page when nothing matches', async () => {
        await addMember('Anna Nowak');
        const res = await http.get('/members?search=zzz').expect(200);
        expect(res.body).toEqual({ items: [], total: 0, page: 1, limit: 20 });
      });

      it('returns an empty page beyond the last page', async () => {
        await addMember('Anna Nowak');
        const res = await http.get('/members?page=5').expect(200);
        expect(res.body.items).toEqual([]);
        expect(res.body.total).toBe(1);
      });

      it.each([
        ['an empty search', '?search='],
        ['a blank search', '?search=%20%20'],
        ['a search over 100 characters', `?search=${'a'.repeat(101)}`],
        ['a repeated search', '?search=a&search=b'],
        ['an object as search', '?search[x]=a'],
        ['an unknown parameter', '?name=anna'],
        ['a page of 0', '?page=0'],
        ['a limit over 100', '?limit=101'],
      ])('returns 400 for %s', async (_label, query) => {
        await http.get(`/members${query}`).expect(400);
      });

      it('accepts a search of exactly 100 characters, trimmed', async () => {
        await addMember('Anna Nowak');
        await http.get(`/members?search=%20${'a'.repeat(100)}%20`).expect(200);
      });
    });

    describe('database guarantees', () => {
      it('rejects a second member with the same card number', async () => {
        const created = await http
          .post('/members')
          .send({ name: 'Reader', email: 'reader@example.com' })
          .expect(201);
        await expect(
          app
            .get(DataSource)
            .query(
              'INSERT INTO members (name, email, card_number) VALUES ($1, $2, $3)',
              ['Other', 'other@example.com', created.body.cardNumber],
            ),
        ).rejects.toThrow(/members_card_number_key/);
      });

      it('rejects a member without a card number', async () => {
        await expect(
          app
            .get(DataSource)
            .query(
              'INSERT INTO members (name, email, card_number) VALUES ($1, $2, NULL)',
              ['Reader', 'reader@example.com'],
            ),
        ).rejects.toThrow(/card_number/);
      });
    });
  });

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

    it('gives a new book one copy with an inventory number', async () => {
      const bookId = await createBook();
      const copies = await copiesOf(bookId);
      expect(copies).toHaveLength(1);
      expect(copies[0].inventory_number).toMatch(INVENTORY_NUMBER);
    });

    it('does not leave a copy behind when a duplicate ISBN is rejected', async () => {
      const book = {
        isbn: '9780141439518',
        title: 'Pride and Prejudice',
        author: 'Jane Austen',
      };
      await http.post('/books').send(book).expect(201);
      const res = await http.post('/books').send(book).expect(409);
      expect(res.body.message).toBe(
        'A book with ISBN 9780141439518 already exists',
      );
      const rows: { count: string }[] = await app
        .get(DataSource)
        .query('SELECT count(*) FROM copies');
      expect(rows[0].count).toBe('1');
    });

    it('deletes a book without loan history together with its copies', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      await http.delete(`/books/${bookId}`).expect(204);
      expect(await copiesOf(bookId)).toEqual([]);
    });

    describe('search and sort', () => {
      let searchIsbn = 0;
      async function addBook(
        title: string,
        author = 'Some Author',
        publishedYear?: number,
      ): Promise<string> {
        searchIsbn++;
        const res = await http
          .post('/books')
          .send({
            isbn: `978100${String(searchIsbn).padStart(7, '0')}`,
            title,
            author,
            publishedYear,
          })
          .expect(201);
        return res.body.id;
      }

      async function titlesFor(query: string): Promise<string[]> {
        const res = await http.get(`/books${query}`).expect(200);
        return res.body.items.map((b: { title: string }) => b.title);
      }

      it('finds a book by part of its title, and by its author', async () => {
        await addBook('The Left Hand of Darkness', 'Ursula Le Guin');
        await addBook('Dune', 'Frank Herbert');
        expect(await titlesFor('?search=hand')).toEqual([
          'The Left Hand of Darkness',
        ]);
        expect(await titlesFor('?search=herb')).toEqual(['Dune']);
      });

      it('finds words split between the title and the author, in any order', async () => {
        await addBook('Dune', 'Frank Herbert');
        await addBook('Dune Messiah', 'Someone Else');
        expect(await titlesFor('?search=dune%20herbert')).toEqual(['Dune']);
        expect(await titlesFor('?search=herbert%20dune')).toEqual(['Dune']);
        expect(await titlesFor('?search=frank%20du')).toEqual(['Dune']);
      });

      it('ignores case and accents, including ł', async () => {
        await addBook('Wiśniowy sad', 'Anton Czechow');
        await addBook('Lalka', 'Bolesław Prus');
        expect(await titlesFor('?search=WISNIOWY')).toEqual(['Wiśniowy sad']);
        expect(await titlesFor('?search=boleslaw')).toEqual(['Lalka']);
        expect(await titlesFor(`?search=${encodeURIComponent('ław')}`)).toEqual(
          ['Lalka'],
        );
        expect(await titlesFor('?search=law')).toEqual(['Lalka']);
      });

      it('treats %, _, \\ and U+FF05 as plain characters', async () => {
        await addBook('Plain Title');
        await addBook('Fifty% Off');
        await addBook('Snake_Case');
        await addBook('Back\\Slash');
        expect(await titlesFor('?search=%25')).toEqual(['Fifty% Off']);
        expect(await titlesFor('?search=_')).toEqual(['Snake_Case']);
        expect(await titlesFor(`?search=${encodeURIComponent('\\')}`)).toEqual([
          'Back\\Slash',
        ]);
        expect(
          await titlesFor(`?search=${encodeURIComponent('\uFF05')}`),
        ).toEqual(['Fifty% Off']);
        expect(await titlesFor('?search=P_ain')).toEqual([]);
        expect(await titlesFor('?search=P%25n')).toEqual([]);
      });

      it('returns an empty page when nothing matches', async () => {
        await addBook('Dune', 'Frank Herbert');
        const res = await http.get('/books?search=zzz').expect(200);
        expect(res.body).toEqual({ items: [], total: 0, page: 1, limit: 20 });
      });

      it('sorts by title, author and publishedYear, ascending and descending', async () => {
        await addBook('B title', 'Z author', 2000);
        await addBook('C title', 'X author', 1990);
        await addBook('A title', 'Y author', 2010);
        expect(await titlesFor('')).toEqual(['A title', 'B title', 'C title']);
        expect(await titlesFor('?sort=title&order=asc')).toEqual([
          'A title',
          'B title',
          'C title',
        ]);
        expect(await titlesFor('?sort=title&order=desc')).toEqual([
          'C title',
          'B title',
          'A title',
        ]);
        expect(await titlesFor('?sort=author')).toEqual([
          'C title',
          'A title',
          'B title',
        ]);
        expect(await titlesFor('?sort=author&order=desc')).toEqual([
          'B title',
          'A title',
          'C title',
        ]);
        expect(await titlesFor('?sort=publishedYear')).toEqual([
          'C title',
          'B title',
          'A title',
        ]);
        expect(await titlesFor('?sort=publishedYear&order=desc')).toEqual([
          'A title',
          'B title',
          'C title',
        ]);
      });

      it('puts books without a year last in both directions', async () => {
        await addBook('No year');
        await addBook('Old', 'Some Author', 1900);
        await addBook('New', 'Some Author', 2000);
        expect(await titlesFor('?sort=publishedYear&order=asc')).toEqual([
          'Old',
          'New',
          'No year',
        ]);
        expect(await titlesFor('?sort=publishedYear&order=desc')).toEqual([
          'New',
          'Old',
          'No year',
        ]);
      });

      it('keeps a stable order across pages for books with the same title', async () => {
        const ids = [];
        for (let i = 0; i < 5; i++) {
          ids.push(await addBook('Same title'));
        }
        const seen: string[] = [];
        for (let page = 1; page <= 3; page++) {
          const res = await http.get(`/books?limit=2&page=${page}`).expect(200);
          seen.push(...res.body.items.map((b: { id: string }) => b.id));
        }
        expect(seen).toEqual([...ids].sort());
      });

      it('combines search, sort and pagination, with the right total and copy counts', async () => {
        const a = await addBook('Sea of one', 'Author', 2001);
        const b = await addBook('Sea of two', 'Author', 2003);
        const c = await addBook('Sea of three', 'Author', 2002);
        await addBook('Mountain', 'Author', 2004);
        await addCopy(b);
        await addCopy(b);
        await http
          .post('/loans')
          .send({ bookId: b, memberId: await createMember() })
          .expect(201);

        const res = await http
          .get('/books?search=sea&sort=publishedYear&order=desc&limit=2&page=1')
          .expect(200);
        expect(res.body).toMatchObject({ total: 3, page: 1, limit: 2 });
        expect(
          res.body.items.map(
            (item: {
              id: string;
              availableCopies: number;
              totalCopies: number;
            }) => [item.id, item.availableCopies, item.totalCopies],
          ),
        ).toEqual([
          [b, 2, 3],
          [c, 1, 1],
        ]);

        const page2 = await http
          .get('/books?search=sea&sort=publishedYear&order=desc&limit=2&page=2')
          .expect(200);
        expect(page2.body).toMatchObject({ total: 3, page: 2 });
        expect(page2.body.items.map((i: { id: string }) => i.id)).toEqual([a]);
      });

      it.each([
        ['an empty search', '?search='],
        ['a blank search', '?search=%20%20'],
        ['a search over 100 characters', `?search=${'a'.repeat(101)}`],
        ['a repeated search', '?search=a&search=b'],
        ['an unknown sort', '?sort=isbn'],
        ['an empty sort', '?sort='],
        ['a repeated sort', '?sort=title&sort=author'],
        ['an unknown order', '?order=up'],
        ['an upper case order', '?order=ASC'],
        ['an unknown parameter', '?name=dune'],
      ])('returns 400 for %s', async (_label, query) => {
        await http.get(`/books${query}`).expect(400);
      });
    });

    describe('copy counts', () => {
      async function countsOf(bookId: string) {
        const res = await http.get(`/books/${bookId}`).expect(200);
        return {
          availableCopies: res.body.availableCopies,
          totalCopies: res.body.totalCopies,
        };
      }

      async function borrow(bookId: string, email: string) {
        const res = await http
          .post('/loans')
          .send({ bookId, memberId: await createMember(email) })
          .expect(201);
        return res.body;
      }

      it('shows one available and one total copy for a new book', async () => {
        const bookId = await createBook();
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 1,
          totalCopies: 1,
        });
      });

      it('does not count a copy on loan as available', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        await borrow(bookId, 'a@example.com');
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 1,
          totalCopies: 2,
        });
      });

      it('counts a copy with an overdue loan as not available', async () => {
        const bookId = await createBook();
        fakeNow = new Date('2026-01-01T10:00:00.000Z');
        await borrow(bookId, 'a@example.com');
        fakeNow = null;
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 0,
          totalCopies: 1,
        });
      });

      it('counts a copy as available again after its loan is returned', async () => {
        const bookId = await createBook();
        const loan = await borrow(bookId, 'a@example.com');
        await http.post(`/loans/${loan.id}/return`).expect(200);
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 1,
          totalCopies: 1,
        });
      });

      it('counts only the copies of its own book', async () => {
        const bookId = await createBook();
        const otherId = await createBook();
        await addCopy(bookId);
        await borrow(otherId, 'a@example.com');
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 2,
          totalCopies: 2,
        });
        expect(await countsOf(otherId)).toEqual({
          availableCopies: 0,
          totalCopies: 1,
        });
      });

      it('returns 0 and 0 for a book without copies', async () => {
        const bookId = await createBook();
        await app
          .get(DataSource)
          .query('DELETE FROM copies WHERE book_id = $1', [bookId]);
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 0,
          totalCopies: 0,
        });
        const list = await http.get('/books').expect(200);
        expect(list.body.items[0]).toMatchObject({
          availableCopies: 0,
          totalCopies: 0,
        });
      });

      it('shows the counts of each book in the list, with total, page and order unchanged', async () => {
        const ids: string[] = [];
        for (const [index, title] of ['Cedar', 'Alder', 'Birch'].entries()) {
          const res = await http
            .post('/books')
            .send({ isbn: `978000000100${index}`, title, author: 'Author' })
            .expect(201);
          ids.push(res.body.id);
        }
        const [cedar, alder, birch] = ids;
        await addCopy(alder);
        await addCopy(alder);
        await borrow(alder, 'a@example.com');
        await borrow(birch, 'b@example.com');
        await app
          .get(DataSource)
          .query('DELETE FROM copies WHERE book_id = $1', [cedar]);

        const res = await http.get('/books').expect(200);
        expect(res.body).toMatchObject({ total: 3, page: 1, limit: 20 });
        expect(
          res.body.items.map(
            (item: {
              id: string;
              availableCopies: number;
              totalCopies: number;
            }) => [item.id, item.availableCopies, item.totalCopies],
          ),
        ).toEqual([
          [alder, 2, 3],
          [birch, 0, 1],
          [cedar, 0, 0],
        ]);

        const page2 = await http.get('/books?limit=1&page=2').expect(200);
        expect(page2.body).toMatchObject({ total: 3, page: 2, limit: 1 });
        expect(page2.body.items).toHaveLength(1);
        expect(page2.body.items[0]).toMatchObject({
          id: birch,
          availableCopies: 0,
          totalCopies: 1,
        });
      });

      it('agrees with the copy list and with borrowing', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        await borrow(bookId, 'a@example.com');

        const copies = await http.get(`/books/${bookId}/copies`).expect(200);
        const free = copies.body.items.filter(
          (copy: { loan: unknown }) => copy.loan === null,
        );
        expect((await countsOf(bookId)).availableCopies).toBe(free.length);

        await borrow(bookId, 'b@example.com');
        expect(await countsOf(bookId)).toEqual({
          availableCopies: 0,
          totalCopies: 2,
        });
        await http
          .post('/loans')
          .send({ bookId, memberId: await createMember('c@example.com') })
          .expect(409);
      });

      it('does not add counts to the POST and PATCH responses', async () => {
        const created = await http
          .post('/books')
          .send({ isbn: '9780000002001', title: 'Elm', author: 'Author' })
          .expect(201);
        expect(created.body).not.toHaveProperty('availableCopies');
        expect(created.body).not.toHaveProperty('totalCopies');

        const updated = await http
          .patch(`/books/${created.body.id}`)
          .send({ title: 'Elm, revised' })
          .expect(200);
        expect(updated.body.title).toBe('Elm, revised');
        expect(updated.body).not.toHaveProperty('availableCopies');
        expect(updated.body).not.toHaveProperty('totalCopies');
      });
    });

    describe('due dates', () => {
      // A loan made at this time is due 14 days later.
      const LOANED_AT = new Date('2026-12-01T10:00:00.000Z');
      const DUE_AT = '2026-12-15T10:00:00.000Z';
      const DAY_MS = 86_400_000;
      const SECOND_MS = 1000;
      const dayAfter = (iso: string) =>
        new Date(new Date(iso).getTime() + DAY_MS);

      async function borrowAt(
        bookId: string,
        email: string,
        loanedAt: Date = LOANED_AT,
      ) {
        fakeNow = loanedAt;
        const res = await http
          .post('/loans')
          .send({ bookId, memberId: await createMember(email) })
          .expect(201);
        fakeNow = null;
        return res.body as { id: string; dueAt: string };
      }

      async function dueFiguresOf(bookId: string) {
        const res = await http.get(`/books/${bookId}`).expect(200);
        return {
          overdueCopies: res.body.overdueCopies,
          nextDueAt: res.body.nextDueAt,
        };
      }

      it('shows 0 and null for a book with only free copies', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 0,
          nextDueAt: null,
        });
      });

      it('gives the due date of a current loan, also when a copy is free', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        const loan = await borrowAt(bookId, 'a@example.com');
        fakeNow = dayAfter(LOANED_AT.toISOString());
        const res = await http.get(`/books/${bookId}`).expect(200);
        expect(res.body).toMatchObject({
          availableCopies: 1,
          totalCopies: 2,
          overdueCopies: 0,
          nextDueAt: loan.dueAt,
        });
        expect(loan.dueAt).toBe(DUE_AT);
      });

      it('counts an overdue loan and gives no next date', async () => {
        const bookId = await createBook();
        await borrowAt(bookId, 'a@example.com');
        fakeNow = dayAfter(DUE_AT);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 1,
          nextDueAt: null,
        });
      });

      it('counts the overdue loans and gives the earliest due date of the others', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        await addCopy(bookId);
        await addCopy(bookId);
        await borrowAt(bookId, 'a@example.com', LOANED_AT);
        const early = await borrowAt(
          bookId,
          'b@example.com',
          new Date('2026-12-10T10:00:00.000Z'),
        );
        await borrowAt(
          bookId,
          'c@example.com',
          new Date('2026-12-12T10:00:00.000Z'),
        );
        fakeNow = new Date('2026-12-20T10:00:00.000Z');
        const res = await http.get(`/books/${bookId}`).expect(200);
        expect(res.body).toMatchObject({
          availableCopies: 1,
          totalCopies: 4,
          overdueCopies: 1,
          nextDueAt: early.dueAt,
        });
      });

      it('changes the values after a return', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        const overdue = await borrowAt(bookId, 'a@example.com', LOANED_AT);
        const earlier = await borrowAt(
          bookId,
          'b@example.com',
          new Date('2026-12-10T10:00:00.000Z'),
        );
        fakeNow = new Date('2026-12-16T10:00:00.000Z');
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 1,
          nextDueAt: earlier.dueAt,
        });

        await http.post(`/loans/${overdue.id}/return`).expect(200);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 0,
          nextDueAt: earlier.dueAt,
        });

        await http.post(`/loans/${earlier.id}/return`).expect(200);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 0,
          nextDueAt: null,
        });
      });

      it('treats a loan at its due moment as current and one second later as overdue', async () => {
        const bookId = await createBook();
        await borrowAt(bookId, 'a@example.com');

        fakeNow = new Date(DUE_AT);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 0,
          nextDueAt: DUE_AT,
        });

        fakeNow = new Date(new Date(DUE_AT).getTime() + SECOND_MS);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 1,
          nextDueAt: null,
        });
      });

      it('does not count the loans of another book', async () => {
        const bookId = await createBook();
        const otherId = await createBook();
        await borrowAt(otherId, 'a@example.com');
        fakeNow = dayAfter(DUE_AT);
        expect(await dueFiguresOf(bookId)).toEqual({
          overdueCopies: 0,
          nextDueAt: null,
        });
        expect(await dueFiguresOf(otherId)).toEqual({
          overdueCopies: 1,
          nextDueAt: null,
        });
      });

      it('shows the values of each book in the list as in the single book', async () => {
        const free = await createBook();
        const current = await createBook();
        const overdue = await createBook();
        const none = await createBook();
        await app
          .get(DataSource)
          .query('DELETE FROM copies WHERE book_id = $1', [none]);
        const loan = await borrowAt(current, 'a@example.com');
        await borrowAt(
          overdue,
          'b@example.com',
          new Date('2026-11-01T10:00:00.000Z'),
        );
        fakeNow = new Date('2026-12-05T10:00:00.000Z');

        const res = await http.get('/books').expect(200);
        const byId = new Map(
          res.body.items.map(
            (item: {
              id: string;
              overdueCopies: number;
              nextDueAt: string | null;
            }) => [
              item.id,
              { overdueCopies: item.overdueCopies, nextDueAt: item.nextDueAt },
            ],
          ),
        );
        expect(res.body.total).toBe(4);
        expect(byId.get(free)).toEqual({ overdueCopies: 0, nextDueAt: null });
        expect(byId.get(current)).toEqual({
          overdueCopies: 0,
          nextDueAt: loan.dueAt,
        });
        expect(byId.get(overdue)).toEqual({
          overdueCopies: 1,
          nextDueAt: null,
        });
        expect(byId.get(none)).toEqual({ overdueCopies: 0, nextDueAt: null });
        for (const [id, figures] of byId) {
          expect(await dueFiguresOf(id as string)).toEqual(figures);
        }
      });

      it('shows 0, 0, 0 and null for a book without copies', async () => {
        const bookId = await createBook();
        await app
          .get(DataSource)
          .query('DELETE FROM copies WHERE book_id = $1', [bookId]);
        const res = await http.get(`/books/${bookId}`).expect(200);
        expect(res.body).toMatchObject({
          availableCopies: 0,
          totalCopies: 0,
          overdueCopies: 0,
          nextDueAt: null,
        });
      });

      it('does not add the values to the POST and PATCH responses', async () => {
        const created = await http
          .post('/books')
          .send({ isbn: '9780000003001', title: 'Fir', author: 'Author' })
          .expect(201);
        expect(created.body).not.toHaveProperty('overdueCopies');
        expect(created.body).not.toHaveProperty('nextDueAt');

        const updated = await http
          .patch(`/books/${created.body.id}`)
          .send({ title: 'Fir, revised' })
          .expect(200);
        expect(updated.body).not.toHaveProperty('overdueCopies');
        expect(updated.body).not.toHaveProperty('nextDueAt');
      });

      it('agrees with the copy list and with GET /loans/overdue', async () => {
        const bookId = await createBook();
        await addCopy(bookId);
        await addCopy(bookId);
        await borrowAt(bookId, 'a@example.com', LOANED_AT);
        await borrowAt(
          bookId,
          'b@example.com',
          new Date('2026-12-02T10:00:00.000Z'),
        );
        await borrowAt(
          bookId,
          'c@example.com',
          new Date('2026-12-10T10:00:00.000Z'),
        );
        fakeNow = new Date('2026-12-20T10:00:00.000Z');

        const book = await http.get(`/books/${bookId}`).expect(200);
        const copies = await http.get(`/books/${bookId}/copies`).expect(200);
        const overdueLoans = await http.get('/loans/overdue').expect(200);

        const overdueInCopies = copies.body.items.filter(
          (copy: { loan: { status: string } | null }) =>
            copy.loan?.status === 'overdue',
        );
        expect(book.body.overdueCopies).toBe(2);
        expect(overdueInCopies).toHaveLength(book.body.overdueCopies);
        expect(overdueLoans.body.total).toBe(book.body.overdueCopies);
        const currentDueDates = copies.body.items
          .filter(
            (copy: { loan: { status: string } | null }) =>
              copy.loan?.status === 'current',
          )
          .map((copy: { loan: { dueAt: string } }) => copy.loan.dueAt);
        expect(currentDueDates).toEqual([book.body.nextDueAt]);
      });
    });
  });

  describe('copies', () => {
    const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

    it('adds a copy to a book', async () => {
      const bookId = await createBook();
      const res = await http.post(`/books/${bookId}/copies`).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        inventoryNumber: expect.stringMatching(INVENTORY_NUMBER),
        loan: null,
      });
      expect(await copiesOf(bookId)).toHaveLength(2);
    });

    it('gives parallel adds different inventory numbers', async () => {
      const bookId = await createBook();
      const results = await Promise.all(
        [1, 2, 3].map(() => http.post(`/books/${bookId}/copies`).expect(201)),
      );
      const numbers = results.map((res) => res.body.inventoryNumber);
      expect(new Set(numbers).size).toBe(3);
    });

    it('returns 404 when adding a copy to an unknown book', async () => {
      await http.post(`/books/${UNKNOWN_ID}/copies`).expect(404);
    });

    it('returns 400 when adding a copy to an invalid book id', async () => {
      await http.post('/books/not-a-uuid/copies').expect(400);
    });

    it('lists the copies of a book by inventory number', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      const expected = await copiesOf(bookId);
      expect(res.body).toMatchObject({ total: 2, page: 1, limit: 20 });
      expect(res.body.items).toEqual(
        expected.map((copy) => ({
          id: copy.id,
          inventoryNumber: copy.inventory_number,
          loan: null,
        })),
      );
    });

    it('shows the active loan of a copy without member data', async () => {
      const bookId = await createBook();
      const loan = await http
        .post('/loans')
        .send({ bookId, memberId: await createMember() })
        .expect(201);
      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      expect(res.body.items).toEqual([
        {
          id: loan.body.copy.id,
          inventoryNumber: loan.body.copy.inventoryNumber,
          loan: {
            id: loan.body.id,
            dueAt: loan.body.dueAt,
            status: 'current',
          },
        },
      ]);
    });

    it('shows a copy as free after its loan is returned', async () => {
      const bookId = await createBook();
      const loan = await http
        .post('/loans')
        .send({ bookId, memberId: await createMember() })
        .expect(201);
      await http.post(`/loans/${loan.body.id}/return`).expect(200);
      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].loan).toBeNull();
    });

    it('shows the right loan for each copy of a book', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      await addCopy(bookId);

      // Lent long ago, so it is overdue at the real current time.
      fakeNow = new Date('2026-01-01T10:00:00.000Z');
      const overdue = await http
        .post('/loans')
        .send({ bookId, memberId: await createMember('a@example.com') })
        .expect(201);
      fakeNow = null;
      const current = await http
        .post('/loans')
        .send({ bookId, memberId: await createMember('b@example.com') })
        .expect(201);

      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      const copies = await copiesOf(bookId);
      const loanOf = (copyId: string) =>
        [overdue.body, current.body].find((loan) => loan.copy.id === copyId);
      expect(res.body.total).toBe(3);
      expect(res.body.items).toEqual(
        copies.map((copy) => {
          const loan = loanOf(copy.id);
          return {
            id: copy.id,
            inventoryNumber: copy.inventory_number,
            loan: loan
              ? {
                  id: loan.id,
                  dueAt: loan.dueAt,
                  status: loan === overdue.body ? 'overdue' : 'current',
                }
              : null,
          };
        }),
      );
      expect(overdue.body.dueAt).toBe('2026-01-15T10:00:00.000Z');
      expect(
        res.body.items.filter((item: { loan: unknown }) => item.loan === null),
      ).toHaveLength(1);
    });

    describe('loan status', () => {
      const LOANED_AT = new Date('2026-12-01T10:00:00.000Z');
      const DUE_AT = new Date('2026-12-15T10:00:00.000Z');

      async function statusAt(bookId: string, now: Date) {
        fakeNow = now;
        const res = await http.get(`/books/${bookId}/copies`).expect(200);
        return res.body.items[0].loan.status;
      }

      async function borrowOne() {
        const bookId = await createBook();
        fakeNow = LOANED_AT;
        await http
          .post('/loans')
          .send({ bookId, memberId: await createMember() })
          .expect(201);
        return bookId;
      }

      it('says current before the due date and overdue after it', async () => {
        const bookId = await borrowOne();
        expect(
          await statusAt(bookId, new Date('2026-12-10T10:00:00.000Z')),
        ).toBe('current');
        expect(
          await statusAt(bookId, new Date('2026-12-16T10:00:00.000Z')),
        ).toBe('overdue');
      });

      it('says current at the due moment and overdue one second later', async () => {
        const bookId = await borrowOne();
        expect(await statusAt(bookId, DUE_AT)).toBe('current');
        expect(await statusAt(bookId, new Date(DUE_AT.getTime() + 1000))).toBe(
          'overdue',
        );
      });
    });

    it('lists a copy with loan history once, with its active loan', async () => {
      const bookId = await createBook();
      const memberId = await createMember();
      const first = await http
        .post('/loans')
        .send({ bookId, memberId })
        .expect(201);
      await http.post(`/loans/${first.body.id}/return`).expect(200);
      const second = await http
        .post('/loans')
        .send({ bookId, memberId })
        .expect(201);

      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items).toEqual([
        {
          id: second.body.copy.id,
          inventoryNumber: second.body.copy.inventoryNumber,
          loan: {
            id: second.body.id,
            dueAt: second.body.dueAt,
            status: 'current',
          },
        },
      ]);
      expect(second.body.id).not.toBe(first.body.id);
    });

    it('lists only the copies of the requested book', async () => {
      const bookId = await createBook();
      await createBook();
      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      const copies = await copiesOf(bookId);
      expect(res.body.total).toBe(1);
      expect(res.body.items.map((item: { id: string }) => item.id)).toEqual(
        copies.map((copy) => copy.id),
      );
    });

    it('orders copies by inventory number, not by insertion', async () => {
      const bookId = await createBook();
      // The sequence starts at 1, so it never hands out C-000000: this copy
      // is inserted last but sorts first.
      const [{ id }]: { id: string }[] = await app
        .get(DataSource)
        .query(
          `INSERT INTO copies (book_id, inventory_number) VALUES ($1, 'C-000000') RETURNING id`,
          [bookId],
        );
      const res = await http.get(`/books/${bookId}/copies`).expect(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).toMatchObject({
        id,
        inventoryNumber: 'C-000000',
      });
    });

    it('paginates the copies of a book', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      await addCopy(bookId);
      const all = await copiesOf(bookId);

      const page2 = await http
        .get(`/books/${bookId}/copies?limit=2&page=2`)
        .expect(200);
      expect(page2.body).toMatchObject({ total: 3, page: 2, limit: 2 });
      expect(page2.body.items.map((copy: { id: string }) => copy.id)).toEqual([
        all[2].id,
      ]);
    });

    it('returns 404 when listing the copies of an unknown book', async () => {
      await http.get(`/books/${UNKNOWN_ID}/copies`).expect(404);
    });

    it('returns 400 when listing the copies of an invalid book id', async () => {
      await http.get('/books/not-a-uuid/copies').expect(400);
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

    it('returns 409 when no copy of a book is free', async () => {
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
      expect(res.body.message).toBe('No copy of this book is available');
    });

    it('lends two copies of a book to two members', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');

      const first = await http
        .post('/loans')
        .send({ bookId, memberId: firstMemberId })
        .expect(201);
      const second = await http
        .post('/loans')
        .send({ bookId, memberId: secondMemberId })
        .expect(201);

      expect(first.body.copy.id).not.toBe(second.body.copy.id);
      // The free copy with the lowest inventory number goes first.
      const copies = await copiesOf(bookId);
      expect(first.body.copy.id).toBe(copies[0].id);
      expect(second.body.copy.id).toBe(copies[1].id);
    });

    it('returns 409 when a member asks for a second copy of the same book', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const memberId = await createMember();

      await http.post('/loans').send({ bookId, memberId }).expect(201);
      const res = await http
        .post('/loans')
        .send({ bookId, memberId })
        .expect(409);
      expect(res.body.message).toBe('Member already has a copy of this book');
    });

    it('lends the last copy only once when two requests arrive at the same time', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const holderId = await createMember('holder@example.com');
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');
      await http
        .post('/loans')
        .send({ bookId, memberId: holderId })
        .expect(201);

      const results = await Promise.all([
        http.post('/loans').send({ bookId, memberId: firstMemberId }),
        http.post('/loans').send({ bookId, memberId: secondMemberId }),
      ]);
      const statuses = results
        .map((result) => result.status)
        .sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
    });

    it('gives two parallel requests for a book with two free copies different copies', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');

      const results = await Promise.all([
        http.post('/loans').send({ bookId, memberId: firstMemberId }),
        http.post('/loans').send({ bookId, memberId: secondMemberId }),
      ]);
      expect(results.map((result) => result.status)).toEqual([201, 201]);
      expect(results[0].body.copy.id).not.toBe(results[1].body.copy.id);
    });

    it('lends to the same member only once when two requests arrive at the same time', async () => {
      const bookId = await createBook();
      await addCopy(bookId);
      const memberId = await createMember();

      const results = await Promise.all([
        http.post('/loans').send({ bookId, memberId }),
        http.post('/loans').send({ bookId, memberId }),
      ]);
      const statuses = results
        .map((result) => result.status)
        .sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
    });

    it('lends a copy again after it is returned', async () => {
      const bookId = await createBook();
      const firstMemberId = await createMember('first@example.com');
      const secondMemberId = await createMember('second@example.com');

      const first = await http
        .post('/loans')
        .send({ bookId, memberId: firstMemberId })
        .expect(201);
      await http.post(`/loans/${first.body.id}/return`).expect(200);
      const second = await http
        .post('/loans')
        .send({ bookId, memberId: secondMemberId })
        .expect(201);
      expect(second.body.copy.id).toBe(first.body.copy.id);
    });

    it('names the copy in every loan response', async () => {
      const bookId = await createBook();
      const memberId = await createMember();

      const borrowed = await http
        .post('/loans')
        .send({ bookId, memberId })
        .expect(201);
      const copy = borrowed.body.copy;
      expect(copy.inventoryNumber).toMatch(INVENTORY_NUMBER);
      expect(borrowed.body).toMatchObject({ bookId, memberId });
      expect(borrowed.body).not.toHaveProperty('copyId');

      const fetched = await http.get(`/loans/${borrowed.body.id}`).expect(200);
      expect(fetched.body.copy).toEqual(copy);
      expect(fetched.body).not.toHaveProperty('copyId');

      const returned = await http
        .post(`/loans/${borrowed.body.id}/return`)
        .expect(200);
      expect(returned.body.copy).toEqual(copy);
      expect(returned.body).not.toHaveProperty('copyId');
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

    describe('overdue loan blocks borrowing', () => {
      const OVERDUE_MESSAGE = 'Member has an overdue loan';

      // Lends a book at a moment long past, so the loan is overdue at the
      // real current time.
      async function borrowLongAgo(memberId: string) {
        fakeNow = new Date('2026-01-01T10:00:00.000Z');
        const res = await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(201);
        fakeNow = null;
        return res.body as { id: string; dueAt: string };
      }

      it('returns 409 when the member has an overdue loan', async () => {
        const memberId = await createMember();
        await borrowLongAgo(memberId);

        const res = await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(409);
        expect(res.body.message).toBe(OVERDUE_MESSAGE);
      });

      it('allows a loan at the due moment and refuses it one second later', async () => {
        const memberId = await createMember();
        const overdue = await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(201);
        const dueAt = new Date(overdue.body.dueAt);

        fakeNow = dueAt;
        await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(201);

        fakeNow = new Date(dueAt.getTime() + 1000);
        const res = await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(409);
        expect(res.body.message).toBe(OVERDUE_MESSAGE);
      });

      it('allows a loan again after the overdue book is returned', async () => {
        const memberId = await createMember();
        const overdue = await borrowLongAgo(memberId);
        await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(409);

        await http.post(`/loans/${overdue.id}/return`).expect(200);
        await http
          .post('/loans')
          .send({ bookId: await createBook(), memberId })
          .expect(201);
      });

      it("does not refuse a member because of another member's overdue loan", async () => {
        await borrowLongAgo(await createMember('late@example.com'));
        await http
          .post('/loans')
          .send({
            bookId: await createBook(),
            memberId: await createMember('punctual@example.com'),
          })
          .expect(201);
      });

      it('creates no loan when the request is refused', async () => {
        const memberId = await createMember();
        await borrowLongAgo(memberId);
        const bookId = await createBook();

        await http.post('/loans').send({ bookId, memberId }).expect(409);

        const [{ count }]: { count: string }[] = await app
          .get(DataSource)
          .query('SELECT count(*) FROM loans');
        expect(count).toBe('1');
        const copies = await http.get(`/books/${bookId}/copies`).expect(200);
        expect(copies.body.items[0].loan).toBeNull();
      });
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

    describe('database guarantees', () => {
      const insert = `INSERT INTO loans (book_id, copy_id, member_id, loaned_at, due_at)
        VALUES ($1, $2, $3, now(), now() + interval '14 days')`;

      it('has database guarantee: one active loan per copy', async () => {
        const bookId = await createBook();
        const [copy] = await copiesOf(bookId);
        const firstMemberId = await createMember('first@example.com');
        const secondMemberId = await createMember('second@example.com');
        const db = app.get(DataSource);

        await db.query(insert, [bookId, copy.id, firstMemberId]);
        await expect(
          db.query(insert, [bookId, copy.id, secondMemberId]),
        ).rejects.toThrow(/loans_one_active_per_copy/);
      });

      it('has database guarantee: one active loan per member and book', async () => {
        const bookId = await createBook();
        const [copy] = await copiesOf(bookId);
        const otherCopyId = await addCopy(bookId);
        const memberId = await createMember();
        const db = app.get(DataSource);

        await db.query(insert, [bookId, copy.id, memberId]);
        await expect(
          db.query(insert, [bookId, otherCopyId, memberId]),
        ).rejects.toThrow(/loans_one_active_per_member_and_book/);
      });

      it("has database guarantee: a loan's copy belongs to the loan's book", async () => {
        const bookId = await createBook();
        const [otherCopy] = await copiesOf(await createBook());
        const memberId = await createMember();

        await expect(
          app.get(DataSource).query(insert, [bookId, otherCopy.id, memberId]),
        ).rejects.toThrow(/loans_copy_matches_book/);
      });

      it('has database guarantee: inventory numbers are unique', async () => {
        const bookId = await createBook();
        const [copy] = await copiesOf(bookId);

        await expect(
          app
            .get(DataSource)
            .query(
              'INSERT INTO copies (book_id, inventory_number) VALUES ($1, $2)',
              [bookId, copy.inventory_number],
            ),
        ).rejects.toThrow(/copies_inventory_number_key/);
      });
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
      const res = await http.delete(`/books/${bookId}`).expect(409);
      expect(res.body.message).toBe(
        'Cannot delete a book that has loan history',
      );
      expect(await copiesOf(bookId)).toHaveLength(1);
    });

    it('records the loan date and due date from the clock', async () => {
      fakeNow = new Date('2026-03-01T08:00:00.000Z');
      const loan = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId: await createMember() })
        .expect(201);
      expect(loan.body.loanedAt).toBe('2026-03-01T08:00:00.000Z');
      expect(loan.body.dueAt).toBe('2026-03-15T08:00:00.000Z');
    });

    it('records the return date from the clock', async () => {
      const loan = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId: await createMember() })
        .expect(201);

      fakeNow = new Date('2030-06-01T12:00:00.000Z');
      const returned = await http
        .post(`/loans/${loan.body.id}/return`)
        .expect(200);
      expect(returned.body.returnedAt).toBe('2030-06-01T12:00:00.000Z');
    });
  });

  describe('overdue loans', () => {
    const DAY_MS = 86_400_000;

    async function borrow(memberId: string) {
      const res = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId })
        .expect(201);
      return res.body as {
        id: string;
        bookId: string;
        dueAt: string;
        copy: { id: string; inventoryNumber: string };
      };
    }

    async function listOverdue(query = '') {
      const res = await http.get(`/loans/overdue${query}`).expect(200);
      return res.body as {
        items: { id: string; status: string }[];
        total: number;
        page: number;
        limit: number;
      };
    }

    const ids = (body: { items: { id: string }[] }) =>
      body.items.map((item) => item.id);

    // Go around the API to set values it cannot produce, like setLoanedAt.
    const setDueAt = (loanId: string, dueAt: Date) =>
      app
        .get(DataSource)
        .query('UPDATE loans SET due_at = $1 WHERE id = $2', [dueAt, loanId]);

    it('routes /loans/overdue to the overdue list, not to GET /loans/:id', async () => {
      expect(await listOverdue()).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
      });
    });

    it('still returns 400 for an invalid loan id', async () => {
      await http.get('/loans/not-a-uuid').expect(400);
    });

    it('lists an overdue loan with its member and book', async () => {
      const memberId = await createMember();
      fakeNow = new Date('2026-11-20T09:30:00.000Z');
      const loan = await borrow(memberId);

      fakeNow = new Date('2026-12-10T00:00:00.000Z');
      expect(await listOverdue()).toEqual({
        items: [
          {
            id: loan.id,
            loanedAt: '2026-11-20T09:30:00.000Z',
            dueAt: '2026-12-04T09:30:00.000Z',
            returnedAt: null,
            status: 'overdue',
            book: {
              id: loan.bookId,
              title: 'Test book',
              author: 'Test author',
            },
            copy: loan.copy,
            member: { id: memberId, name: 'Reader' },
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
      });
    });

    it('does not list a loan at its due moment, and lists it one second later', async () => {
      const loan = await borrow(await createMember());
      const dueAt = new Date(loan.dueAt);

      fakeNow = dueAt;
      expect((await listOverdue()).total).toBe(0);

      fakeNow = new Date(dueAt.getTime() + 1000);
      const after = await listOverdue();
      expect(ids(after)).toEqual([loan.id]);
      expect(after.items[0].status).toBe('overdue');
    });

    it('does not list a loan returned after its due date', async () => {
      const loan = await borrow(await createMember());
      const dueAt = new Date(loan.dueAt);

      fakeNow = new Date(dueAt.getTime() + DAY_MS);
      const returned = await http.post(`/loans/${loan.id}/return`).expect(200);
      expect(new Date(returned.body.returnedAt).getTime()).toBeGreaterThan(
        dueAt.getTime(),
      );

      expect(await listOverdue()).toMatchObject({ items: [], total: 0 });
    });

    it('lists overdue loans of every member', async () => {
      const first = await borrow(await createMember('first@example.com'));
      const second = await borrow(await createMember('second@example.com'));

      fakeNow = new Date(Date.now() + 15 * DAY_MS);
      const body = await listOverdue();
      expect(ids(body).sort()).toEqual([first.id, second.id].sort());
      expect(body.total).toBe(2);
    });

    it('paginates overdue loans, longest overdue first', async () => {
      const memberId = await createMember();
      const start = new Date('2026-01-01T00:00:00.000Z').getTime();
      fakeNow = new Date(start);
      const first = await borrow(memberId);
      fakeNow = new Date(start + DAY_MS);
      const second = await borrow(memberId);
      fakeNow = new Date(start + 2 * DAY_MS);
      const third = await borrow(memberId);
      // Borrowed last but due first, so due-date order differs from both
      // loan-date order and insertion order.
      await setDueAt(third.id, new Date(start + 3 * DAY_MS));

      fakeNow = new Date(start + 30 * DAY_MS);
      const page1 = await listOverdue('?limit=2');
      expect(ids(page1)).toEqual([third.id, first.id]);
      expect(page1.total).toBe(3);

      const page2 = await listOverdue('?limit=2&page=2');
      expect(ids(page2)).toEqual([second.id]);
      expect(page2).toMatchObject({ total: 3, page: 2, limit: 2 });
    });

    it('orders loans with the same due date by id', async () => {
      // Six loans, so two members: each can hold MAX_ACTIVE_LOANS (3).
      const memberIds = [
        await createMember('first@example.com'),
        await createMember('second@example.com'),
      ];
      fakeNow = new Date('2026-01-01T00:00:00.000Z');
      const loans: { id: string }[] = [];
      for (const memberId of memberIds) {
        for (let i = 0; i < MAX_ACTIVE_LOANS; i++) {
          loans.push(await borrow(memberId));
        }
      }

      // Catches a reversed tie-break. A missing one can't be caught reliably
      // here: PostgreSQL may return the rows in id order anyway.
      // Postgres compares uuids byte-wise, same as lowercase hex strings.
      const expected = loans.map((loan) => loan.id).sort();

      fakeNow = new Date('2026-02-01T00:00:00.000Z');
      expect(ids(await listOverdue())).toEqual(expected);
    });

    it('rejects invalid pagination and unknown query parameters with 400', async () => {
      for (const query of ['?limit=0', '?page=0', '?status=overdue']) {
        await http.get(`/loans/overdue${query}`).expect(400);
      }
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

    // Goes around the API: changes only loaned_at, leaving due_at as the
    // API set it, which is all the ordering tests below depend on.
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

    it('includes the copy of each loan', async () => {
      const memberId = await createMember();
      const loan = await http
        .post('/loans')
        .send({ bookId: await createBook(), memberId })
        .expect(201);

      const body = await listLoans(memberId);
      expect(body.items[0]).toMatchObject({ copy: loan.body.copy });
      expect(loan.body.copy.inventoryNumber).toMatch(INVENTORY_NUMBER);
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

  describe('page upper bound', () => {
    const routes: [
      string,
      (ids: { bookId: string; memberId: string }) => string,
    ][] = [
      ['GET /books', () => '/books'],
      ['GET /books/:id/copies', ({ bookId }) => `/books/${bookId}/copies`],
      ['GET /members', () => '/members'],
      [
        'GET /members/:id/loans',
        ({ memberId }) => `/members/${memberId}/loans`,
      ],
      ['GET /loans/overdue', () => '/loans/overdue'],
    ];

    describe.each(routes)('%s', (_name, pathFor) => {
      let path: string;

      beforeEach(async () => {
        path = pathFor({
          bookId: await createBook(),
          memberId: await createMember(),
        });
      });

      it('returns an empty page at page=1000000', async () => {
        const res = await http.get(path).query({ page: 1000000 }).expect(200);
        expect(res.body.items).toEqual([]);
      });

      it('rejects page=1000001 with 400', async () => {
        await http.get(path).query({ page: 1000001 }).expect(400);
      });

      it('rejects page=99999999999999999999 with 400', async () => {
        await http
          .get(path)
          .query({ page: '99999999999999999999' })
          .expect(400);
      });
    });
  });
});
