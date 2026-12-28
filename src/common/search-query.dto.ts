import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationQueryDto } from './pagination.dto.js';

export const SEARCH_MIN_LENGTH = 1;
export const SEARCH_MAX_LENGTH = 100;

export class SearchQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    minLength: SEARCH_MIN_LENGTH,
    maxLength: SEARCH_MAX_LENGTH,
    description: 'Words that must all be found; case and accents ignored',
  })
  @IsOptional()
  // A repeated parameter arrives as an array and is left for IsString to reject.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(SEARCH_MIN_LENGTH)
  @MaxLength(SEARCH_MAX_LENGTH)
  search?: string;
}
