import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Paginated } from '../common/pagination.dto.js';
import {
  getConstraintName,
  isPostgresError,
  UNIQUE_VIOLATION,
} from '../common/postgres-errors.js';
import { CreateMemberDto } from './dto/create-member.dto.js';
import { FindMembersQueryDto } from './dto/find-members-query.dto.js';
import { Member } from './member.entity.js';
import { splitSearchWords, wordMatchSql } from '../common/search.js';

const MEMBERS_EMAIL_UNIQUE = 'members_email_key';

export type MemberSummary = Pick<Member, 'id' | 'name' | 'cardNumber'>;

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

  async findAll({
    search,
    page,
    limit,
  }: FindMembersQueryDto): Promise<Paginated<MemberSummary>> {
    const query = this.members
      .createQueryBuilder('m')
      .select(['m.id', 'm.name', 'm.cardNumber'])
      .orderBy('m.name', 'ASC')
      .addOrderBy('m.cardNumber', 'ASC')
      .skip((page - 1) * limit)
      .take(limit);

    splitSearchWords(search ?? '').forEach((word, i) => {
      query.andWhere(wordMatchSql('m.name', `word${i}`), {
        [`word${i}`]: word,
      });
    });

    const [items, total] = await query.getManyAndCount();
    return {
      items: items.map(({ id, name, cardNumber }) => ({
        id,
        name,
        cardNumber,
      })),
      total,
      page,
      limit,
    };
  }

  async findOne(id: string): Promise<Member> {
    const member = await this.members.findOneBy({ id });
    if (!member) {
      throw new NotFoundException(`Member ${id} not found`);
    }
    return member;
  }
}
