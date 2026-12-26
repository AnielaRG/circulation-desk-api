import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCopies1798382434000 implements MigrationInterface {
  name = 'AddCopies1798382434000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // MAXVALUE: lpad would silently truncate a 7-digit number and repeat one.
    await queryRunner.query(`
      CREATE SEQUENCE copy_inventory_seq MAXVALUE 999999
    `);

    await queryRunner.query(`
      CREATE TABLE copies(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        book_id uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        inventory_number varchar(20) NOT NULL UNIQUE
          DEFAULT 'C-' || lpad(nextval('copy_inventory_seq')::text, 6, '0'),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (id, book_id)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX copies_book_id ON copies (book_id)
    `);

    // every existing book gets one copy
    await queryRunner.query(`
      INSERT INTO copies (book_id) SELECT id FROM books ORDER BY created_at, id
    `);

    await queryRunner.query(`ALTER TABLE loans ADD COLUMN copy_id uuid`);

    // unambiguous: each book has exactly one copy at this point
    await queryRunner.query(`
      UPDATE loans SET copy_id = copies.id
        FROM copies WHERE copies.book_id = loans.book_id
    `);

    await queryRunner.query(`
      ALTER TABLE loans ALTER COLUMN copy_id SET NOT NULL
    `);

    // the copy of a loan belongs to the book of that loan
    await queryRunner.query(`
      ALTER TABLE loans ADD CONSTRAINT loans_copy_matches_book
        FOREIGN KEY (copy_id, book_id) REFERENCES copies (id, book_id)
        ON DELETE RESTRICT
    `);

    await queryRunner.query(`
      CREATE INDEX loans_copy_id ON loans (copy_id)
    `);

    await queryRunner.query(`DROP INDEX loans_one_active_per_book`);

    // a copy can have at most one active loan
    await queryRunner.query(`
      CREATE UNIQUE INDEX loans_one_active_per_copy
        ON loans (copy_id) WHERE returned_at IS NULL
    `);

    // a member cannot hold two copies of the same book
    await queryRunner.query(`
      CREATE UNIQUE INDEX loans_one_active_per_member_and_book
        ON loans (member_id, book_id) WHERE returned_at IS NULL
    `);
  }

  // Lossy: copies beyond the first of a book are lost, and the last statement
  // fails when a book has two active loans, because the old rule cannot hold.
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX loans_one_active_per_member_and_book`);
    await queryRunner.query(`DROP INDEX loans_one_active_per_copy`);
    await queryRunner.query(`
      ALTER TABLE loans DROP CONSTRAINT loans_copy_matches_book
    `);
    await queryRunner.query(`ALTER TABLE loans DROP COLUMN copy_id`);
    await queryRunner.query(`DROP TABLE copies`);
    await queryRunner.query(`DROP SEQUENCE copy_inventory_seq`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX loans_one_active_per_book
        ON loans (book_id) WHERE returned_at IS NULL
    `);
  }
}
