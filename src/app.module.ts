import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BooksModule } from './books/books.module.js';
import { CopiesModule } from './copies/copies.module.js';
import { DatabaseModule } from './database/database.module.js';
import { MemberModule } from './members/members.module.js';
import { LoansModule } from './loans/loans.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    BooksModule,
    CopiesModule,
    MemberModule,
    LoansModule,
  ],
})
export class AppModule {}
