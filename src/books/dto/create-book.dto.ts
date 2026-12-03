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

export class CreateBookDto {
  @ApiProperty({ example: '9780141439518' })
  @Matches(/^(\d{9}[\dX]|\d{13})$/, {
    message: 'isbn must be a valid ISBN-10 or ISBN-13 (digits only)',
  })
  isbn: string;

  @ApiProperty({ example: 'Diuna' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  title: string;

  @ApiProperty({ example: 'Frank Herbert' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  author: string;

  @ApiPropertyOptional({ example: 'Frank Herbert' })
  @IsOptional()
  @IsInt()
  @Min(1450)
  @Max(2100)
  publishedYear?: number;
}
