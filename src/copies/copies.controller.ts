import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { CopiesService } from './copies.service.js';

@ApiTags('copies')
@Controller('books')
export class CopiesController {
  constructor(private readonly copiesService: CopiesService) {}

  @Get(':id/copies')
  findByBook(
    @Param('id', ParseIdPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.copiesService.findByBook(id, query);
  }

  @Post(':id/copies')
  add(@Param('id', ParseIdPipe) id: string) {
    return this.copiesService.add(id);
  }
}
