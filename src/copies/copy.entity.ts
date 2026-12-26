import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Book } from '../books/book.entity.js';

@Entity('copies')
export class Copy {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'book_id', type: 'uuid' })
  bookId: string;

  @ManyToOne(() => Book, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'book_id' })
  book?: Book;

  // Given by the database from a sequence. The default is declared so that
  // TypeORM reads the value back after an insert (it does so only for
  // columns with a default); synchronize is off, so it is never run as DDL.
  @Column({
    name: 'inventory_number',
    type: 'varchar',
    length: 20,
    unique: true,
    default: () => "'C-' || lpad(nextval('copy_inventory_seq')::text, 6, '0')",
  })
  inventoryNumber: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
