import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WEBHOOK_DELIVERIES_QUEUE } from '../delivery/delivery.constants';
import { IngestController } from './ingest.controller';
import { IngestService } from './ingest.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: WEBHOOK_DELIVERIES_QUEUE,
    }),
  ],
  controllers: [IngestController],
  providers: [IngestService],
})
export class IngestModule {}
