import { DataSource, QueryRunner } from 'typeorm';
import { InitialSchema1795790434000 } from '../src/database/migrations/1795790434000-InitialSchema.js';
import { AddCopies1798382434000 } from '../src/database/migrations/1798382434000-AddCopies.js';
import { AddMemberCardNumber1798386034000 } from '../src/database/migrations/1798386034000-AddMemberCardNumber.js';

// Runs the migrations by hand in a scratch database, so the data of the
// state before the migration can be set up. The database is dropped in
// afterAll, which vitest also runs when a test fails.
const SCRATCH_DATABASE = 'circulation_desk_card_migration_test';

function urlFor(database: string): string {
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${database}`;
  return url.toString();
}

describe('AddMemberCardNumber migration (e2e)', () => {
  let admin: DataSource;
  let scratch: DataSource;
  let runner: QueryRunner;

  async function cardNumbersByName(): Promise<Record<string, string>> {
    const rows: { name: string; card_number: string }[] = await runner.query(
      'SELECT name, card_number FROM members',
    );
    return Object.fromEntries(rows.map((row) => [row.name, row.card_number]));
  }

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

    await new InitialSchema1795790434000().up(runner);
    await new AddCopies1798382434000().up(runner);

    // The database as it is before card numbers: Anna is the oldest member;
    // Ben and Cara were created at the same moment, so their ids decide.
    // Cara is inserted first, to show that the order is not insertion order.
    await runner.query(`
      INSERT INTO members (id, name, email, created_at) VALUES
        ('00000000-0000-4000-8000-000000000003', 'Cara', 'cara@example.com', '2026-01-02T10:00:00Z'),
        ('00000000-0000-4000-8000-000000000002', 'Ben', 'ben@example.com', '2026-01-02T10:00:00Z'),
        ('00000000-0000-4000-8000-000000000001', 'Anna', 'anna@example.com', '2026-01-01T10:00:00Z')
    `);

    await new AddMemberCardNumber1798386034000().up(runner);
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

  it('gives every existing member a card number, oldest first', async () => {
    expect(await cardNumbersByName()).toEqual({
      Anna: 'M-000001',
      Ben: 'M-000002',
      Cara: 'M-000003',
    });
  });

  it('gives a new member the number after the existing ones', async () => {
    const rows: { card_number: string }[] = await runner.query(`
      INSERT INTO members (name, email) VALUES ('Dan', 'dan@example.com')
      RETURNING card_number
    `);
    expect(rows[0].card_number).toBe('M-000004');
  });

  it('keeps the members when it is reverted, without the card number', async () => {
    await new AddMemberCardNumber1798386034000().down(runner);

    const columns: { column_name: string }[] = await runner.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'members' AND column_name = 'card_number'
    `);
    expect(columns).toEqual([]);
    const sequences: { name: string | null }[] = await runner.query(
      `SELECT to_regclass('member_card_seq') AS name`,
    );
    expect(sequences[0].name).toBeNull();
    const members: { n: string }[] = await runner.query(
      'SELECT count(*) AS n FROM members',
    );
    expect(members[0].n).toBe('4');
    // The extension may have existed before the migration, so it stays.
    const extensions: { extname: string }[] = await runner.query(
      `SELECT extname FROM pg_extension WHERE extname = 'unaccent'`,
    );
    expect(extensions).toEqual([{ extname: 'unaccent' }]);
  });

  it('starts at the first number when there are no members', async () => {
    // Runs on the reverted state of the previous test, so it also shows
    // that the migration can run again after a revert.
    await runner.query('DELETE FROM members');
    await new AddMemberCardNumber1798386034000().up(runner);

    const rows: { card_number: string }[] = await runner.query(`
      INSERT INTO members (name, email) VALUES
        ('Eve', 'eve@example.com'), ('Finn', 'finn@example.com')
      RETURNING card_number
    `);
    expect(rows.map((row) => row.card_number)).toEqual([
      'M-000001',
      'M-000002',
    ]);
  });
});
