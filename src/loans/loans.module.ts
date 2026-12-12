import { Module } from '@nestjs/common';
import { Clock, SystemClock } from '../common/clock.js';
import { LoansController } from './loans.controller.js';
import { LoansService } from './loans.service.js';
import { MemberLoansController } from './member-loans.controller.js';

@Module({
  controllers: [LoansController, MemberLoansController],
  providers: [LoansService, { provide: Clock, useClass: SystemClock }],
})
export class LoansModule {}
