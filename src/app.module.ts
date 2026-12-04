import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BooksModule } from './books/books.module.js';
import { DatabaseModule } from './database/database.module.js';
import { Member } from './members/member.entity.js';
import { LoansModule } from './loans/loans.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    BooksModule,
    Member,
    LoansModule,
  ],
})
export class AppModule {}
