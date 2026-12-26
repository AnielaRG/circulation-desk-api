import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { SearchQueryDto } from '../../common/search-query.dto.js';

export const BOOK_SORT_FIELDS = ['title', 'author', 'publishedYear'] as const;
export type BookSortField = (typeof BOOK_SORT_FIELDS)[number];

export const SORT_ORDERS = ['asc', 'desc'] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export class FindBooksQueryDto extends SearchQueryDto {
  @ApiPropertyOptional({ enum: BOOK_SORT_FIELDS, default: 'title' })
  @IsIn(BOOK_SORT_FIELDS)
  sort: BookSortField = 'title';

  @ApiPropertyOptional({ enum: SORT_ORDERS, default: 'asc' })
  @IsIn(SORT_ORDERS)
  order: SortOrder = 'asc';
}
