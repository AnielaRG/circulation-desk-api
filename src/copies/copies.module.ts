import { Module } from '@nestjs/common';
import { Clock, SystemClock } from '../common/clock.js';
import { CopiesController } from './copies.controller.js';
import { CopiesService } from './copies.service.js';

@Module({
  controllers: [CopiesController],
  providers: [CopiesService, { provide: Clock, useClass: SystemClock }],
})
export class CopiesModule {}
