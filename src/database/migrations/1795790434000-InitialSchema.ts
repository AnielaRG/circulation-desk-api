import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1795790434000 implements MigrationInterface {
  name = 'InitialSchema1795790434000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE books(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        isbn varchar(20) NOT NULL UNIQUE,
        title varchar(300) NOT NULL,
        author varchar(200) NOT NULL,
        published_year int,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE members(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(200) NOT NULL,
        email varchar(320) NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE loans(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        book_id uuid NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
        member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        loaned_at timestamptz NOT NULL,
        due_at timestamptz NOT NULL,
        returned_at timestamptz
      )
    `);

    // a book can have at most one active (not returned) loan
    await queryRunner.query(`
      CREATE UNIQUE INDEX loans_one_active_per_book
        ON loans (book_id) WHERE returned_at IS NULL
    `);

    await queryRunner.query(`
        CREATE INDEX loans_member_id ON loans (member_id)
      `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE loans`);
    await queryRunner.query(`DROP TABLE members`);
    await queryRunner.query(`DROP TABLE books`);
  }
}
