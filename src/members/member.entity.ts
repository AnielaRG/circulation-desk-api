import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('members')
export class Member {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 200 })
  name: string;

  @Column({ type: 'varchar', length: 320, unique: true })
  email: string;

  // Given by the database from a sequence. The default is declared so that
  // TypeORM reads the value back after an insert (it does so only for
  // columns with a default); synchronize is off, so it is never run as DDL.
  @Column({
    name: 'card_number',
    type: 'varchar',
    length: 20,
    unique: true,
    default: () => "'M-' || lpad(nextval('member_card_seq')::text, 6, '0')",
  })
  cardNumber: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
