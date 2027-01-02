import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { WEBHOOK_DELIVERIES_QUEUE } from './delivery.constants';
import { DeliveryProcessor } from './delivery.processor';
import { DeliverySweeper } from './delivery.sweeper';
import { OutboundHttpService } from './outbound-http.service';
import { RateLimiterService } from './rate-limiter.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: WEBHOOK_DELIVERIES_QUEUE,
    }),
  ],
  providers: [RateLimiterService, OutboundHttpService, DeliveryProcessor, DeliverySweeper],
  exports: [BullModule, DeliverySweeper, DeliveryProcessor],
})
export class DeliveryModule {}
