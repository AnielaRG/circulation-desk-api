import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMemberCardNumber1798386034000 implements MigrationInterface {
  name = 'AddMemberCardNumber1798386034000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS unaccent`);

    // MAXVALUE: lpad would silently truncate a 7-digit number and repeat one.
    await queryRunner.query(`
      CREATE SEQUENCE member_card_seq MAXVALUE 999999
    `);

    await queryRunner.query(`
      ALTER TABLE members ADD COLUMN card_number varchar(20)
    `);

    // every existing member gets a number, oldest first
    await queryRunner.query(`
      UPDATE members SET card_number = 'M-' || lpad(numbered.n::text, 6, '0')
        FROM (
          SELECT id, row_number() OVER (ORDER BY created_at, id) AS n
          FROM members
        ) AS numbered
        WHERE members.id = numbered.id
    `);

    // continue after the numbers given above; with no members the first
    // nextval() must return 1
    await queryRunner.query(`
      SELECT setval('member_card_seq', GREATEST(count(*), 1), count(*) > 0)
      FROM members
    `);

    await queryRunner.query(`
      ALTER TABLE members ALTER COLUMN card_number SET NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE members ADD CONSTRAINT members_card_number_key
        UNIQUE (card_number)
    `);

    // last, so that the backfill above does not use the sequence
    await queryRunner.query(`
      ALTER TABLE members ALTER COLUMN card_number SET DEFAULT
        'M-' || lpad(nextval('member_card_seq')::text, 6, '0')
    `);
  }

  // Lossy: the card numbers are gone. The unaccent extension is kept, because
  // it may have existed before this migration and something else may use it.
  // Running `up` again can give members different numbers, so a revert is only
  // safe before cards are issued.
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE members DROP COLUMN card_number`);
    await queryRunner.query(`DROP SEQUENCE member_card_seq`);
  }
}
