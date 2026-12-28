import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { MemberLoansQueryDto } from './dto/member-loans-query.dto.js';
import { LoansService } from './loans.service.js';

@ApiTags('members')
@Controller('members')
export class MemberLoansController {
  constructor(private readonly loansService: LoansService) {}

  @Get(':id/loans')
  findByMember(
    @Param('id', ParseIdPipe) id: string,
    @Query() query: MemberLoansQueryDto,
  ) {
    return this.loansService.findByMember(id, query);
  }
}
