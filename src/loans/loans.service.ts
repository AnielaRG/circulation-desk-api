import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { Book } from '../books/book.entity.js';
import {
  isPostgresError,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { Member } from '../members/member.entity.js';
import { CreateLoanDto } from './dto/create-loan.dto.js';
import { Loan } from './loan.entity.js';
import { calculateDueDate, getBorrowRejection } from './loan-rules.js';

@Injectable()
export class LoansService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async borrow(dto: CreateLoanDto): Promise<Loan> {
    try {
      return await this.borrowInTransaction(dto);
    } catch (error) {
      // Safety net: the unique index on active loans rejected a second loan.
      if (isPostgresError(error, UNIQUE_VIOLATION)) {
        throw new ConflictException('Book is already on loan');
      }
      throw error;
    }
  }

  private borrowInTransaction({
    bookId,
    memberId,
  }: CreateLoanDto): Promise<Loan> {
    return this.dataSource.transaction(async (manager) => {
      // Lock the book and the member rows, so two parallel requests
      // cannot both pass the checks below.
      const book = await manager.findOne(Book, {
        where: { id: bookId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!book) {
        throw new NotFoundException(`Book ${bookId} not found`);
      }

      const member = await manager.findOne(Member, {
        where: { id: memberId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!member) {
        throw new NotFoundException(`Member ${memberId} not found`);
      }

      const bookOnLoan = await manager.exists(Loan, {
        where: { bookId, returnedAt: IsNull() },
      });
      const activeLoansCount = await manager.count(Loan, {
        where: { memberId, returnedAt: IsNull() },
      });

      const rejection = getBorrowRejection({ bookOnLoan, activeLoansCount });
      if (rejection) {
        throw new ConflictException(rejection);
      }

      const loanedAt = new Date();
      const loan = manager.create(Loan, {
        bookId,
        memberId,
        loanedAt,
        dueAt: calculateDueDate(loanedAt),
        returnedAt: null,
      });
      return manager.save(loan);
    });
  }

  returnLoan(id: string): Promise<Loan> {
    return this.dataSource.transaction(async (manager) => {
      const loan = await manager.findOne(Loan, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!loan) {
        throw new NotFoundException(`Loan ${id} not found`);
      }
      if (loan.returnedAt) {
        throw new ConflictException('Loan has already been returned');
      }
      loan.returnedAt = new Date();
      return manager.save(loan);
    });
  }

  async findOne(id: string): Promise<Loan> {
    const loan = await this.dataSource.getRepository(Loan).findOneBy({ id });
    if (!loan) {
      throw new NotFoundException(`Loan ${id} not found`);
    }
    return loan;
  }
}
