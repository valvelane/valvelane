import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WEBHOOK_DELIVERIES_QUEUE } from './delivery.constants';
import { DeliverySweeper } from './delivery.sweeper';

@Module({
  imports: [
    BullModule.registerQueue({
      name: WEBHOOK_DELIVERIES_QUEUE,
    }),
  ],
  providers: [DeliverySweeper],
  exports: [BullModule, DeliverySweeper],
})
export class DeliveryModule {}
