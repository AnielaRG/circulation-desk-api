import { HttpException, Injectable } from '@nestjs/common';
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
import { apiError } from '../common/errors.js';
import { Paginated, PaginationQueryDto } from '../common/pagination.dto.js';
import {
  getConstraintName,
  isPostgresError,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { Copy } from '../copies/copy.entity.js';
import { freeCopyCondition } from '../copies/free-copy.js';
import { Member } from '../members/member.entity.js';
import { getBorrowConflictCode } from './borrow-conflict.js';
import { CreateLoanDto } from './dto/create-loan.dto.js';
import { MemberLoansQueryDto } from './dto/member-loans-query.dto.js';
import { Loan } from './loan.entity.js';
import {
  type BorrowRejection,
  calculateDueDate,
  getBorrowRejection,
  getLoanStatus,
  type LoanStatus,
  MAX_ACTIVE_LOANS,
} from './loan-rules.js';

export interface CopyView {
  id: string;
  inventoryNumber: string;
}

/** The shape of POST /loans, POST /loans/:id/return and GET /loans/:id. */
export interface LoanResponse {
  id: string;
  bookId: string;
  memberId: string;
  copy: CopyView;
  loanedAt: Date;
  dueAt: Date;
  returnedAt: Date | null;
}

export interface MemberLoan {
  id: string;
  loanedAt: Date;
  dueAt: Date;
  returnedAt: Date | null;
  status: LoanStatus;
  book: { id: string; title: string; author: string };
  copy: CopyView;
}

export type OverdueLoan = MemberLoan & {
  member: { id: string; name: string };
};

function toCopyView(copy: Copy): CopyView {
  return { id: copy.id, inventoryNumber: copy.inventoryNumber };
}

function toLoanResponse(loan: Loan, copy: Copy): LoanResponse {
  return {
    id: loan.id,
    bookId: loan.bookId,
    memberId: loan.memberId,
    copy: toCopyView(copy),
    loanedAt: loan.loanedAt,
    dueAt: loan.dueAt,
    returnedAt: loan.returnedAt,
  };
}

/** Maps a loan loaded with its book and copy to the shape both loan lists return. */
function toLoanView(loan: Loan, now: Date): MemberLoan {
  // `loan.book!` and `loan.copy!` are safe: the relations are always loaded
  // and book_id and copy_id are NOT NULL.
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
    copy: toCopyView(loan.copy!),
  };
}

/** The 409 for a code returned by getBorrowRejection. */
function toBorrowRefusal(code: BorrowRejection): HttpException {
  return code === 'loan_limit_reached'
    ? apiError(code, MAX_ACTIVE_LOANS)
    : apiError(code);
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

  async borrow(dto: CreateLoanDto): Promise<LoanResponse> {
    try {
      return await this.borrowInTransaction(dto);
    } catch (error) {
      // Safety net: a unique index on active loans rejected the loan. Any
      // other unique violation is not a loan rule, so it is not a 409.
      if (isPostgresError(error, UNIQUE_VIOLATION)) {
        const code = getBorrowConflictCode(getConstraintName(error));
        if (code) {
          throw apiError(code);
        }
      }
      throw error;
    }
  }

  private borrowInTransaction({
    bookId,
    memberId,
  }: CreateLoanDto): Promise<LoanResponse> {
    return this.dataSource.transaction(async (manager) => {
      // Lock the book and the member rows, so two parallel requests
      // cannot both pass the checks below. The lock on the book also keeps
      // two requests from picking the same free copy, so the copy needs none.
      const book = await manager.findOne(Book, {
        where: { id: bookId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!book) {
        throw apiError('book_not_found', bookId);
      }

      const member = await manager.findOne(Member, {
        where: { id: memberId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!member) {
        throw apiError('member_not_found', memberId);
      }

      // Read the clock once: the overdue check and loanedAt use the same
      // instant.
      const now = this.clock.now();

      // The free copy with the lowest inventory number.
      const freeCopy = await manager
        .createQueryBuilder(Copy, 'copy')
        .where('copy.bookId = :bookId', { bookId })
        .andWhere(freeCopyCondition('copy'))
        .orderBy('copy.inventoryNumber', 'ASC')
        .getOne();
      const memberHasBook = await manager.exists(Loan, {
        where: { bookId, memberId, returnedAt: IsNull() },
      });
      const memberHasOverdueLoan = await manager.exists(Loan, {
        where: { memberId, ...statusFilter('overdue', now) },
      });
      const activeLoansCount = await manager.count(Loan, {
        where: { memberId, returnedAt: IsNull() },
      });

      const rejection = getBorrowRejection({
        hasFreeCopy: freeCopy !== null,
        memberHasBook,
        memberHasOverdueLoan,
        activeLoansCount,
      });
      if (rejection) {
        throw toBorrowRefusal(rejection);
      }
      // Narrows the type only: getBorrowRejection has already refused a
      // missing copy, so this throws the same 409 and is never reached.
      if (!freeCopy) {
        throw apiError('no_free_copy');
      }
      const copy = freeCopy;

      const loan = await manager.save(
        manager.create(Loan, {
          bookId,
          copyId: copy.id,
          memberId,
          loanedAt: now,
          dueAt: calculateDueDate(now),
          returnedAt: null,
        }),
      );
      return toLoanResponse(loan, copy);
    });
  }

  returnLoan(id: string): Promise<LoanResponse> {
    return this.dataSource.transaction(async (manager) => {
      // Lock the loan row only, without relations: FOR UPDATE cannot be
      // applied to the nullable side of an outer join. The copy is loaded
      // afterwards.
      const loan = await manager.findOne(Loan, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!loan) {
        throw apiError('loan_not_found', id);
      }
      if (loan.returnedAt) {
        throw apiError('loan_already_returned');
      }
      loan.returnedAt = this.clock.now();
      await manager.save(loan);
      const copy = await manager.findOneByOrFail(Copy, { id: loan.copyId });
      return toLoanResponse(loan, copy);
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
      throw apiError('member_not_found', memberId);
    }

    // Read the clock once: the filter and the status of every row use
    // the same instant.
    const now = this.clock.now();
    const [loans, total] = await this.dataSource
      .getRepository(Loan)
      .findAndCount({
        where: { memberId, ...statusFilter(status, now) },
        relations: { book: true, copy: true },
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
        relations: { book: true, copy: true, member: true },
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

  async findOne(id: string): Promise<LoanResponse> {
    const loan = await this.dataSource.getRepository(Loan).findOne({
      where: { id },
      relations: { copy: true },
    });
    if (!loan) {
      throw apiError('loan_not_found', id);
    }
    // `loan.copy!` is safe: the relation is loaded and copy_id is NOT NULL.
    return toLoanResponse(loan, loan.copy!);
  }
}
