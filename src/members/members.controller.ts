import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { MembersService } from './members.service.js';
import { CreateMemberDto } from './dto/create-member.dto.js';
import { FindMembersQueryDto } from './dto/find-members-query.dto.js';

@ApiTags('members')
@Controller('members')
export class MembersController {
  constructor(private readonly membersService: MembersService) {}

  @Post()
  create(@Body() dto: CreateMemberDto) {
    return this.membersService.create(dto);
  }

  @Get()
  findAll(@Query() query: FindMembersQueryDto) {
    return this.membersService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIdPipe) id: string) {
    return this.membersService.findOne(id);
  }
}
