import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Paginated, PaginationQueryDto } from '../common/pagination.dto.js';
import {
  FOREIGN_KEY_VIOLATION,
  getConstraintName,
  isPostgresError,
  RESTRICT_VIOLATION,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { Copy } from '../copies/copy.entity.js';
import { Book } from './book.entity.js';
import { CreateBookDto } from './dto/create-book.dto.js';
import { UpdateBookDto } from './dto/update-book.dto.js';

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

  async findAll({ page, limit }: PaginationQueryDto): Promise<Paginated<Book>> {
    const [items, total] = await this.books.findAndCount({
      order: { title: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total, page, limit };
  }

  async findOne(id: string): Promise<Book> {
    const book = await this.books.findOneBy({ id });

    if (!book) {
      throw new NotFoundException(`Book ${id} not found`);
    }

    return book;
  }

  async update(id: string, dto: UpdateBookDto): Promise<Book> {
    const book = await this.findOne(id);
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
    const book = await this.findOne(id);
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
