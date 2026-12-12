import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { MemberLoansQueryDto } from './dto/member-loans-query.dto.js';
import { LoansService } from './loans.service.js';

@ApiTags('members')
@Controller('members')
export class MemberLoansController {
  constructor(private readonly loansService: LoansService) {}

  @Get(':id/loans')
  findByMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MemberLoansQueryDto,
  ) {
    return this.loansService.findByMember(id, query);
  }
}
