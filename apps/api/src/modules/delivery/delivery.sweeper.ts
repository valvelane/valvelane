import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DeliveryStatus, DestinationStatus } from '@valvelane/shared';
import { Queue } from 'bullmq';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from './delivery.constants';

const SWEEP_INTERVAL_MS = 15_000;
const PENDING_GRACE_MS = 10_000;
const STALE_PROCESSING_MS = 2 * 60_000;
const SWEEP_BATCH_SIZE = 100;

@Injectable()
export class DeliverySweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliverySweeper.name);
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(WEBHOOK_DELIVERIES_QUEUE)
    private readonly deliveryQueue: Queue,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.sweep();
    }, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async sweep(): Promise<{ enqueuedPending: number; recoveredStale: number }> {
    if (this.sweeping) {
      return { enqueuedPending: 0, recoveredStale: 0 };
    }

    this.sweeping = true;
    try {
      const enqueuedPending = await this.enqueueOrphanedPending();
      const recoveredStale = await this.recoverStaleProcessing();
      return { enqueuedPending, recoveredStale };
    } catch (error) {
      this.logger.warn(`Delivery sweep failed: ${error instanceof Error ? error.message : String(error)}`);
      return { enqueuedPending: 0, recoveredStale: 0 };
    } finally {
      this.sweeping = false;
    }
  }

  private async enqueueOrphanedPending(): Promise<number> {
    const cutoff = new Date(Date.now() - PENDING_GRACE_MS);
    const pending = await this.prisma.delivery.findMany({
      where: {
        status: DeliveryStatus.PENDING,
        enqueuedAt: null,
        createdAt: { lt: cutoff },
        destination: {
          status: DestinationStatus.ACTIVE,
          archivedAt: null,
        },
      },
      select: {
        id: true,
        maxAttempts: true,
      },
      take: SWEEP_BATCH_SIZE,
      orderBy: { createdAt: 'asc' },
    });

    if (pending.length === 0) {
      return 0;
    }

    await this.deliveryQueue.addBulk(
      pending.map((delivery) => ({
        name: 'deliver',
        data: { deliveryId: delivery.id },
        opts: {
          jobId: delivery.id,
          attempts: delivery.maxAttempts,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      })),
    );

    await this.prisma.delivery.updateMany({
      where: { id: { in: pending.map((item) => item.id) } },
      data: { enqueuedAt: new Date() },
    });

    return pending.length;
  }

  private async recoverStaleProcessing(): Promise<number> {
    const staleCutoff = new Date(Date.now() - STALE_PROCESSING_MS);
    const stale = await this.prisma.delivery.findMany({
      where: {
        status: DeliveryStatus.PROCESSING,
        updatedAt: { lt: staleCutoff },
      },
      select: {
        id: true,
        maxAttempts: true,
        attemptCount: true,
      },
      take: SWEEP_BATCH_SIZE,
      orderBy: { updatedAt: 'asc' },
    });

    if (stale.length === 0) {
      return 0;
    }

    const now = new Date();
    const ids = stale.map((item) => item.id);

    await this.prisma.delivery.updateMany({
      where: {
        id: { in: ids },
        status: DeliveryStatus.PROCESSING,
      },
      data: {
        status: DeliveryStatus.RETRYING,
        enqueuedAt: now,
        nextRetryAt: now,
      },
    });

    await this.deliveryQueue.addBulk(
      stale.map((delivery) => ({
        name: 'deliver',
        data: { deliveryId: delivery.id },
        opts: {
          jobId: `${delivery.id}:retry:${delivery.attemptCount}:${now.getTime()}`,
          attempts: delivery.maxAttempts,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      })),
    );

    return stale.length;
  }
}
