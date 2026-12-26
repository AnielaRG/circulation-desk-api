import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { CopiesService } from './copies.service.js';

@ApiTags('copies')
@Controller('books')
export class CopiesController {
  constructor(private readonly copiesService: CopiesService) {}

  @Get(':id/copies')
  findByBook(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.copiesService.findByBook(id, query);
  }

  @Post(':id/copies')
  add(@Param('id', ParseUUIDPipe) id: string) {
    return this.copiesService.add(id);
  }
}
