import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Book } from '../books/book.entity.js';
import { Paginated, PaginationQueryDto } from '../common/pagination.dto.js';
import {
  FOREIGN_KEY_VIOLATION,
  getConstraintName,
  isPostgresError,
} from '../common/postgres-errors.js';
import { Clock } from '../common/clock.js';
import { Loan } from '../loans/loan.entity.js';
import { getLoanStatus, type LoanStatus } from '../loans/loan-rules.js';
import { Copy } from './copy.entity.js';

// The name PostgreSQL gave the foreign key from copies.book_id to books.
const COPIES_BOOK_FOREIGN_KEY = 'copies_book_id_fkey';

/**
 * The shape of a copy in both copy routes; `loan` is its active loan, whose
 * status is current or overdue.
 */
export interface CopyResponse {
  id: string;
  inventoryNumber: string;
  loan: { id: string; dueAt: Date; status: LoanStatus } | null;
}

interface CopyRow {
  id: string;
  inventoryNumber: string;
  loanId: string | null;
  loanDueAt: Date | null;
}

@Injectable()
export class CopiesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly clock: Clock,
  ) {}

  async add(bookId: string): Promise<CopyResponse> {
    try {
      // The database gives the inventory number; save reads it back.
      const repository = this.dataSource.getRepository(Copy);
      const copy = await repository.save(repository.create({ bookId }));
      return { id: copy.id, inventoryNumber: copy.inventoryNumber, loan: null };
    } catch (error) {
      // No lock on the book: a book deleted in the meantime is rejected by
      // the foreign key, the same as a book that never existed.
      if (
        isPostgresError(error, FOREIGN_KEY_VIOLATION) &&
        getConstraintName(error) === COPIES_BOOK_FOREIGN_KEY
      ) {
        throw new NotFoundException(`Book ${bookId} not found`);
      }
      throw error;
    }
  }

  async findByBook(
    bookId: string,
    { page, limit }: PaginationQueryDto,
  ): Promise<Paginated<CopyResponse>> {
    const bookExists = await this.dataSource.getRepository(Book).exists({
      where: { id: bookId },
    });
    if (!bookExists) {
      throw new NotFoundException(`Book ${bookId} not found`);
    }

    const total = await this.dataSource.getRepository(Copy).countBy({ bookId });

    const rows = await this.dataSource
      .createQueryBuilder()
      .select('copy.id', 'id')
      .addSelect('copy.inventoryNumber', 'inventoryNumber')
      .addSelect('loan.id', 'loanId')
      .addSelect('loan.dueAt', 'loanDueAt')
      .from(Copy, 'copy')
      .leftJoin(
        Loan,
        'loan',
        'loan.copyId = copy.id AND loan.returnedAt IS NULL',
      )
      .where('copy.bookId = :bookId', { bookId })
      .orderBy('copy.inventoryNumber', 'ASC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<CopyRow>();

    // Read the clock once: every row gets its status at the same moment.
    const now = this.clock.now();
    // `row.loanDueAt!` is safe: it is only read when loanId is set, and
    // loans.due_at is NOT NULL.
    const items = rows.map((row) => ({
      id: row.id,
      inventoryNumber: row.inventoryNumber,
      loan: row.loanId
        ? {
            id: row.loanId,
            dueAt: row.loanDueAt!,
            status: getLoanStatus(
              { dueAt: row.loanDueAt!, returnedAt: null },
              now,
            ),
          }
        : null,
    }));
    return { items, total, page, limit };
  }
}
