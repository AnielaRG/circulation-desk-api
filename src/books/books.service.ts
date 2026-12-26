import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Paginated } from '../common/pagination.dto.js';
import {
  FOREIGN_KEY_VIOLATION,
  getConstraintName,
  isPostgresError,
  RESTRICT_VIOLATION,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { Copy } from '../copies/copy.entity.js';
import { freeCopyCondition } from '../copies/free-copy.js';
import { Book } from './book.entity.js';
import { splitSearchWords, wordMatchSql } from '../common/search.js';
import { CreateBookDto } from './dto/create-book.dto.js';
import {
  BookSortField,
  FindBooksQueryDto,
} from './dto/find-books-query.dto.js';
import { UpdateBookDto } from './dto/update-book.dto.js';

/** The two numbers GET /books and GET /books/:id add to a book. */
interface CopyCounts {
  availableCopies: number;
  totalCopies: number;
}

export type BookWithCopies = Book & CopyCounts;

const NO_COPIES: CopyCounts = { availableCopies: 0, totalCopies: 0 };

// The value from the request only picks a key here; it never goes into the SQL.
const BOOK_SORT_COLUMNS: Record<BookSortField, string> = {
  title: 'b.title',
  author: 'b.author',
  publishedYear: 'b.publishedYear',
};

// The name PostgreSQL gave the unique constraint on books.isbn.
const BOOKS_ISBN_CONSTRAINT = 'books_isbn_key';

@Injectable()
export class BooksService {
  constructor(
    @InjectRepository(Book) private readonly books: Repository<Book>,
  ) {}

  async create(dto: CreateBookDto): Promise<Book> {
    try {
      // A new book starts with one copy, saved together with it.
      return await this.books.manager.transaction(async (manager) => {
        const book = await manager.save(manager.create(Book, dto));
        await manager.save(manager.create(Copy, { bookId: book.id }));
        return book;
      });
    } catch (error) {
      // The copies table has a unique inventory number too: only the ISBN
      // constraint means the ISBN is taken.
      if (
        isPostgresError(error, UNIQUE_VIOLATION) &&
        getConstraintName(error) === BOOKS_ISBN_CONSTRAINT
      ) {
        throw new ConflictException(
          `A book with ISBN ${dto.isbn} already exists`,
        );
      }
      throw error;
    }
  }

  async findAll({
    search,
    sort,
    order,
    page,
    limit,
  }: FindBooksQueryDto): Promise<Paginated<BookWithCopies>> {
    const query = this.books
      .createQueryBuilder('b')
      .skip((page - 1) * limit)
      .take(limit);

    // Books without a year come last in both directions; ties by title, then id.
    const direction = order === 'asc' ? 'ASC' : 'DESC';
    query.orderBy(BOOK_SORT_COLUMNS[sort], direction, 'NULLS LAST');
    if (sort !== 'title') {
      query.addOrderBy('b.title', 'ASC');
    }
    query.addOrderBy('b.id', 'ASC');

    // A word may be in the title or the author; ISBN is not searched.
    splitSearchWords(search ?? '').forEach((word, i) => {
      query.andWhere(wordMatchSql(`(b.title || ' ' || b.author)`, `word${i}`), {
        [`word${i}`]: word,
      });
    });

    const [books, total] = await query.getManyAndCount();
    const counts = await this.countCopies(books.map((book) => book.id));
    const items = books.map((book) =>
      Object.assign(book, counts.get(book.id) ?? NO_COPIES),
    );
    return { items, total, page, limit };
  }

  async findOne(id: string): Promise<BookWithCopies> {
    const book = await this.findBook(id);
    const counts = await this.countCopies([id]);
    return Object.assign(book, counts.get(id) ?? NO_COPIES);
  }

  private async findBook(id: string): Promise<Book> {
    const book = await this.books.findOneBy({ id });

    if (!book) {
      throw new NotFoundException(`Book ${id} not found`);
    }

    return book;
  }

  /** One grouped query for the given books; a book without copies has no row. */
  private async countCopies(
    bookIds: string[],
  ): Promise<Map<string, CopyCounts>> {
    if (bookIds.length === 0) {
      return new Map();
    }
    const rows = await this.books.manager
      .createQueryBuilder(Copy, 'copy')
      .select('copy.bookId', 'bookId')
      .addSelect('count(*)::int', 'totalCopies')
      .addSelect(
        `count(*) FILTER (WHERE ${freeCopyCondition('copy')})::int`,
        'availableCopies',
      )
      .where('copy.bookId IN (:...bookIds)', { bookIds })
      .groupBy('copy.bookId')
      .getRawMany<CopyCounts & { bookId: string }>();
    return new Map(
      rows.map(({ bookId, availableCopies, totalCopies }) => [
        bookId,
        { availableCopies, totalCopies },
      ]),
    );
  }

  async update(id: string, dto: UpdateBookDto): Promise<Book> {
    const book = await this.findBook(id);
    try {
      return await this.books.save(this.books.merge(book, dto));
    } catch (error) {
      if (isPostgresError(error, UNIQUE_VIOLATION)) {
        throw new ConflictException(
          `A book with ISBN ${dto.isbn} already exists`,
        );
      }
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const book = await this.findBook(id);
    try {
      await this.books.remove(book);
    } catch (error) {
      // PostgreSQL 18 reports ON DELETE RESTRICT as 23001, earlier versions
      // report it as 23503, and NO ACTION is 23503 everywhere: check both.
      if (
        isPostgresError(error, RESTRICT_VIOLATION) ||
        isPostgresError(error, FOREIGN_KEY_VIOLATION)
      ) {
        throw new ConflictException(
          'Cannot delete a book that has loan history',
        );
      }
      throw error;
    }
  }
}
