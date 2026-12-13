import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  DataSource,
  FindOptionsWhere,
  IsNull,
  LessThan,
  MoreThanOrEqual,
  Not,
} from 'typeorm';
import { Book } from '../books/book.entity.js';
import { Clock } from '../common/clock.js';
import { Paginated, PaginationQueryDto } from '../common/pagination.dto.js';
import {
  isPostgresError,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { Member } from '../members/member.entity.js';
import { CreateLoanDto } from './dto/create-loan.dto.js';
import { MemberLoansQueryDto } from './dto/member-loans-query.dto.js';
import { Loan } from './loan.entity.js';
import {
  calculateDueDate,
  getBorrowRejection,
  getLoanStatus,
  type LoanStatus,
} from './loan-rules.js';

export interface MemberLoan {
  id: string;
  loanedAt: Date;
  dueAt: Date;
  returnedAt: Date | null;
  status: LoanStatus;
  book: { id: string; title: string; author: string };
}

export type OverdueLoan = MemberLoan & {
  member: { id: string; name: string };
};

/** Maps a loan loaded with its book to the shape both loan lists return. */
function toLoanView(loan: Loan, now: Date): MemberLoan {
  // `loan.book!` is safe: the relation is always loaded and book_id is NOT NULL.
  return {
    id: loan.id,
    loanedAt: loan.loanedAt,
    dueAt: loan.dueAt,
    returnedAt: loan.returnedAt,
    status: getLoanStatus(loan, now),
    book: {
      id: loan.bookId,
      title: loan.book!.title,
      author: loan.book!.author,
    },
  };
}

/** The SQL counterpart of getLoanStatus; `now` is a bound parameter. */
function statusFilter(
  status: LoanStatus | undefined,
  now: Date,
): FindOptionsWhere<Loan> {
  switch (status) {
    case 'returned':
      return { returnedAt: Not(IsNull()) };
    case 'overdue':
      return { returnedAt: IsNull(), dueAt: LessThan(now) };
    case 'current':
      return { returnedAt: IsNull(), dueAt: MoreThanOrEqual(now) };
    case undefined:
      return {};
    default: {
      // Compile-time check: a new LOAN_STATUSES value must get a case above.
      const unhandled: never = status;
      throw new Error(`Unhandled loan status: ${String(unhandled)}`);
    }
  }
}

@Injectable()
export class LoansService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly clock: Clock,
  ) {}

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

      const loanedAt = this.clock.now();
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
      loan.returnedAt = this.clock.now();
      return manager.save(loan);
    });
  }

  async findByMember(
    memberId: string,
    { status, page, limit }: MemberLoansQueryDto,
  ): Promise<Paginated<MemberLoan>> {
    const memberExists = await this.dataSource.getRepository(Member).exists({
      where: { id: memberId },
    });
    if (!memberExists) {
      throw new NotFoundException(`Member ${memberId} not found`);
    }

    // Read the clock once: the filter and the status of every row use
    // the same instant.
    const now = this.clock.now();
    const [loans, total] = await this.dataSource
      .getRepository(Loan)
      .findAndCount({
        where: { memberId, ...statusFilter(status, now) },
        relations: { book: true },
        order: { loanedAt: 'DESC', id: 'DESC' },
        skip: (page - 1) * limit,
        take: limit,
      });

    const items = loans.map((loan) => toLoanView(loan, now));
    return { items, total, page, limit };
  }

  async findOverdue({
    page,
    limit,
  }: PaginationQueryDto): Promise<Paginated<OverdueLoan>> {
    // Read the clock once: the filter and the status of every row use
    // the same instant.
    const now = this.clock.now();
    const [loans, total] = await this.dataSource
      .getRepository(Loan)
      .findAndCount({
        where: statusFilter('overdue', now),
        relations: { book: true, member: true },
        // Longest overdue first; id keeps the order stable across pages.
        order: { dueAt: 'ASC', id: 'ASC' },
        skip: (page - 1) * limit,
        take: limit,
      });

    // `loan.member!` is safe: the relation is always loaded and member_id is NOT NULL.
    const items = loans.map((loan) => ({
      ...toLoanView(loan, now),
      member: { id: loan.memberId, name: loan.member!.name },
    }));
    return { items, total, page, limit };
  }

  async findOne(id: string): Promise<Loan> {
    const loan = await this.dataSource.getRepository(Loan).findOneBy({ id });
    if (!loan) {
      throw new NotFoundException(`Loan ${id} not found`);
    }
    return loan;
  }
}
