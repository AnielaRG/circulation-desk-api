import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const TITLE_MAX_LENGTH = 300;
export const AUTHOR_MAX_LENGTH = 200;
export const MIN_PUBLISHED_YEAR = 1450;
export const MAX_PUBLISHED_YEAR = 2100;

export class CreateBookDto {
  @ApiProperty({ example: '9780441172719' })
  @Matches(/^(\d{9}[\dX]|\d{13})$/, {
    message: 'isbn must be a valid ISBN-10 or ISBN-13 (digits only)',
  })
  isbn: string;

  @ApiProperty({ example: 'Dune' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX_LENGTH)
  title: string;

  @ApiProperty({ example: 'Frank Herbert' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(AUTHOR_MAX_LENGTH)
  author: string;

  @ApiPropertyOptional({ example: 1965 })
  @IsOptional()
  @IsInt()
  @Min(MIN_PUBLISHED_YEAR)
  @Max(MAX_PUBLISHED_YEAR)
  publishedYear?: number;
}
