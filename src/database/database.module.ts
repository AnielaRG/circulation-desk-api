import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Book } from '../books/book.entity.js';
import { Copy } from '../copies/copy.entity.js';
import { Loan } from '../loans/loan.entity.js';
import { Member } from '../members/member.entity.js';
import { InitialSchema1795790434000 } from './migrations/1795790434000-InitialSchema.js';
import { AddCopies1798382434000 } from './migrations/1798382434000-AddCopies.js';
import { AddMemberCardNumber1798386034000 } from './migrations/1798386034000-AddMemberCardNumber.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.getOrThrow<string>('DATABASE_URL'),
        entities: [Book, Copy, Member, Loan],
        migrations: [
          InitialSchema1795790434000,
          AddCopies1798382434000,
          AddMemberCardNumber1798386034000,
        ],
        migrationsRun: true,
        synchronize: false,
      }),
    }),
  ],
})
export class DatabaseModule {}
