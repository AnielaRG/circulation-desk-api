import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  getConstraintName,
  isPostgresError,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { CreateMemberDto } from './dto/create-member.dto.js';
import { Member } from './member.entity.js';

const MEMBERS_EMAIL_UNIQUE = 'members_email_key';

@Injectable()
export class MembersService {
  constructor(
    @InjectRepository(Member) private readonly members: Repository<Member>,
  ) {}

  async create(dto: CreateMemberDto): Promise<Member> {
    try {
      return await this.members.save(this.members.create(dto));
    } catch (error) {
      if (
        isPostgresError(error, UNIQUE_VIOLATION) &&
        getConstraintName(error) === MEMBERS_EMAIL_UNIQUE
      ) {
        throw new ConflictException(
          `A member with email ${dto.email} already exists`,
        );
      }
      throw error;
    }
  }

  async findOne(id: string): Promise<Member> {
    const member = await this.members.findOneBy({ id });
    if (!member) {
      throw new NotFoundException(`Member ${id} not found`);
    }
    return member;
  }
}
