import { DataSource, QueryRunner } from 'typeorm';
import { InitialSchema1795790434000 } from '../src/database/migrations/1795790434000-InitialSchema.js';
import { AddCopies1798382434000 } from '../src/database/migrations/1798382434000-AddCopies.js';

// Runs the migrations by hand in a scratch database, so the data of the
// state before the migration can be set up. The database is dropped in
// afterAll, which vitest also runs when a test fails.
const SCRATCH_DATABASE = 'circulation_desk_migration_test';

function urlFor(database: string): string {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${database}`;
  return url.toString();
}

describe('AddCopies migration (e2e)', () => {
  let admin: DataSource;
  let scratch: DataSource;
  let runner: QueryRunner;

  beforeAll(async () => {
    admin = new DataSource({ type: 'postgres', url: urlFor('postgres') });
    await admin.initialize();
    await admin.query(
      `DROP DATABASE IF EXISTS ${SCRATCH_DATABASE} WITH (FORCE)`,
    );
    await admin.query(`CREATE DATABASE ${SCRATCH_DATABASE}`);

    scratch = new DataSource({
      type: 'postgres',
      url: urlFor(SCRATCH_DATABASE),
    });
    await scratch.initialize();
    runner = scratch.createQueryRunner();

    // The database as it is before copies: two books with loan history
    // (one of them with an active loan) and one book without loans.
    await new InitialSchema1795790434000().up(runner);
    await runner.query(`
      INSERT INTO books (id, isbn, title, author) VALUES
        ('c7fa6690-7177-4e03-b3df-878eaf3638a9', '1', 'On loan', 'A'),
        ('4fff3092-c675-48ab-ab4c-dc2edd1be2fc', '2', 'Returned', 'A'),
        ('857eb2b9-bf19-4b25-a926-c97a90c4e6c9', '3', 'Never lent', 'A')
    `);
    await runner.query(`
      INSERT INTO members (id, name, email) VALUES
        ('377b17e7-865f-44dd-93bd-5c246a1e2084', 'Anna', 'anna@example.com')
    `);
    await runner.query(`
      INSERT INTO loans (book_id, member_id, loaned_at, due_at, returned_at) VALUES
        ('c7fa6690-7177-4e03-b3df-878eaf3638a9', '377b17e7-865f-44dd-93bd-5c246a1e2084', now(), now(), NULL),
        ('c7fa6690-7177-4e03-b3df-878eaf3638a9', '377b17e7-865f-44dd-93bd-5c246a1e2084', now(), now(), now()),
        ('4fff3092-c675-48ab-ab4c-dc2edd1be2fc', '377b17e7-865f-44dd-93bd-5c246a1e2084', now(), now(), now())
    `);

    await new AddCopies1798382434000().up(runner);
  });

  afterAll(async () => {
    try {
      await runner?.release();
      if (scratch?.isInitialized) {
        await scratch.destroy();
      }
    } finally {
      if (admin?.isInitialized) {
        await admin.query(
          `DROP DATABASE IF EXISTS ${SCRATCH_DATABASE} WITH (FORCE)`,
        );
        await admin.destroy();
      }
    }
  });

  it('gives every existing book one copy', async () => {
    const rows: { book_id: string; copies: string; numbers: string[] }[] =
      await runner.query(`
        SELECT book_id, count(*) AS copies, array_agg(inventory_number) AS numbers
        FROM copies GROUP BY book_id
      `);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.copies).toBe('1');
      expect(row.numbers[0]).toMatch(/^C-\d{6}$/);
    }
  });

  it('points every existing loan at the copy of its book', async () => {
    const rows: { n: string }[] = await runner.query(`
      SELECT count(*) AS n FROM loans
      JOIN copies ON copies.id = loans.copy_id AND copies.book_id = loans.book_id
    `);
    expect(rows[0].n).toBe('3');
  });

  it('keeps active and returned loans', async () => {
    const rows: { total: string; active: string }[] = await runner.query(`
      SELECT count(*) AS total, count(*) FILTER (WHERE returned_at IS NULL) AS active
      FROM loans
    `);
    expect(rows[0]).toEqual({ total: '3', active: '1' });
  });

  it('reverts when no book has two active loans', async () => {
    await new AddCopies1798382434000().down(runner);

    const tables: { name: string | null }[] = await runner.query(
      `SELECT to_regclass('copies') AS name`,
    );
    expect(tables[0].name).toBeNull();
    const columns: { column_name: string }[] = await runner.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'loans' AND column_name = 'copy_id'
    `);
    expect(columns).toEqual([]);
    const loans: { n: string }[] = await runner.query(
      'SELECT count(*) AS n FROM loans',
    );
    expect(loans[0].n).toBe('3');
    // The old rule is back.
    await expect(
      runner.query(`
        INSERT INTO loans (book_id, member_id, loaned_at, due_at) VALUES
          ('c7fa6690-7177-4e03-b3df-878eaf3638a9', '377b17e7-865f-44dd-93bd-5c246a1e2084', now(), now())
      `),
    ).rejects.toThrow(/loans_one_active_per_book/);
  });
});
