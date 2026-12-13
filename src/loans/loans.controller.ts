import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PaginationQueryDto } from '../common/pagination.dto.js';
import { CreateLoanDto } from './dto/create-loan.dto.js';
import { LoansService } from './loans.service.js';

@ApiTags('loans')
@Controller('loans')
export class LoansController {
  constructor(private readonly loansService: LoansService) {}

  @Post()
  borrow(@Body() dto: CreateLoanDto) {
    return this.loansService.borrow(dto);
  }

  @Post(':id/return')
  @HttpCode(200)
  returnLoan(@Param('id', ParseUUIDPipe) id: string) {
    return this.loansService.returnLoan(id);
  }

  // Declared before ':id': the Express adapter matches routes in
  // declaration order, so ':id' would otherwise catch 'overdue'.
  @Get('overdue')
  findOverdue(@Query() query: PaginationQueryDto) {
    return this.loansService.findOverdue(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.loansService.findOne(id);
  }
}
