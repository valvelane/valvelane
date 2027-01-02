import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { DeliveryStatus, DestinationStatus } from '@valvelane/shared';
import { DelayedError, Job } from 'bullmq';
import { computeHmacHex, decryptSecret } from '../../common/security/crypto.util';
import { appConfig } from '../../config/app.config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from './delivery.constants';
import { OutboundHttpService } from './outbound-http.service';
import { RateLimiterService } from './rate-limiter.service';

const STALE_PROCESSING_MS = 2 * 60_000;
const BASE_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 3_600_000;
const CIRCUIT_OPEN_DELAY_MS = 60_000;

@Processor(WEBHOOK_DELIVERIES_QUEUE, { concurrency: 20 })
export class DeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliveryProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimiter: RateLimiterService,
    private readonly outboundHttp: OutboundHttpService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {
    super();
  }

  async process(job: Job<{ deliveryId: string }, void, string>): Promise<void> {
    const { deliveryId } = job.data;

    const delivery = await this.prisma.delivery.findUnique({
      where: { id: deliveryId },
      include: {
        event: true,
        destination: true,
      },
    });

    if (!delivery) {
      return;
    }

    const staleCutoff = new Date(Date.now() - STALE_PROCESSING_MS);
    const claimed = await this.prisma.delivery.updateMany({
      where: {
        id: deliveryId,
        OR: [
          { status: DeliveryStatus.PENDING },
          { status: DeliveryStatus.RETRYING },
          { status: DeliveryStatus.PAUSED },
          { status: DeliveryStatus.PROCESSING, updatedAt: { lt: staleCutoff } },
        ],
      },
      data: { status: DeliveryStatus.PROCESSING },
    });

    if (claimed.count === 0) {
      return;
    }

    if (delivery.destination.archivedAt !== null) {
      await this.prisma.delivery.update({
        where: { id: deliveryId },
        data: {
          status: DeliveryStatus.FAILED,
          lastError: 'Destination was archived before delivery',
          failedAt: new Date(),
        },
      });
      return;
    }

    if (delivery.destination.status === DestinationStatus.PAUSED) {
      await this.prisma.delivery.update({
        where: { id: deliveryId },
        data: { status: DeliveryStatus.PAUSED },
      });
      return;
    }

    if (delivery.destination.status === DestinationStatus.CIRCUIT_OPEN) {
      const nextAt = Date.now() + CIRCUIT_OPEN_DELAY_MS;
      await this.prisma.delivery.update({
        where: { id: deliveryId },
        data: {
          status: DeliveryStatus.RETRYING,
          nextRetryAt: new Date(nextAt),
        },
      });
      await job.moveToDelayed(nextAt, job.token);
      throw new DelayedError();
    }

    const rateCheck = await this.rateLimiter.checkAndConsume(
      delivery.destinationId,
      delivery.destination.rateLimitPerSec,
    );

    if (!rateCheck.allowed) {
      const nextAt = Date.now() + rateCheck.delayMs;
      await this.prisma.delivery.update({
        where: { id: deliveryId },
        data: {
          status: delivery.attemptCount === 0 ? DeliveryStatus.PENDING : DeliveryStatus.RETRYING,
          nextRetryAt: new Date(nextAt),
        },
      });
      await job.moveToDelayed(nextAt, job.token);
      throw new DelayedError();
    }

    const outboundHeaders = this.buildOutboundHeaders(
      delivery.id,
      delivery.event.id,
      delivery.event.rawBody,
      delivery.destination.signingSecretEncrypted,
      delivery.destination.customHeadersEncrypted,
    );

    const result = await this.outboundHttp.send({
      url: delivery.destination.url,
      body: delivery.event.rawBody,
      contentType: delivery.event.contentType,
      headers: outboundHeaders,
      timeoutMs: delivery.destination.timeoutMs,
    });

    const attemptNumber = delivery.attemptCount + 1;

    await this.prisma.deliveryAttempt.create({
      data: {
        deliveryId: delivery.id,
        projectId: delivery.projectId,
        attemptNumber,
        requestHeaders: outboundHeaders as Prisma.InputJsonValue,
        responseStatusCode: result.statusCode,
        responseHeaders: (result.responseHeaders ?? undefined) as Prisma.InputJsonValue | undefined,
        responseBodyTruncated: result.responseBodyTruncated,
        latencyMs: result.latencyMs,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
      },
    });

    const isSuccess =
      result.statusCode !== null && result.statusCode >= 200 && result.statusCode < 300;

    if (isSuccess) {
      await this.prisma.$transaction(async (tx) => {
        await tx.delivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.DELIVERED,
            attemptCount: attemptNumber,
            lastStatusCode: result.statusCode,
            lastError: null,
            deliveredAt: new Date(),
            nextRetryAt: null,
          },
        });

        if (delivery.destination.consecutiveFailures > 0) {
          await tx.destination.update({
            where: { id: delivery.destinationId },
            data: { consecutiveFailures: 0 },
          });
        }
      });
      return;
    }

    const isNonRetryable4xx =
      result.statusCode !== null &&
      result.statusCode >= 400 &&
      result.statusCode < 500 &&
      result.statusCode !== 408 &&
      result.statusCode !== 429;

    if (isNonRetryable4xx) {
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          attemptCount: attemptNumber,
          lastStatusCode: result.statusCode,
          lastError: result.errorMessage,
          failedAt: new Date(),
          nextRetryAt: null,
        },
      });
      return;
    }

    const updatedFailures = delivery.destination.consecutiveFailures + 1;
    const shouldTripCircuit = updatedFailures >= this.config.policies.circuitBreakerThreshold;

    await this.prisma.destination.update({
      where: { id: delivery.destinationId },
      data: {
        consecutiveFailures: updatedFailures,
        ...(shouldTripCircuit ? { status: DestinationStatus.CIRCUIT_OPEN } : {}),
      },
    });

    if (attemptNumber >= delivery.maxAttempts) {
      await this.prisma.delivery.update({
        where: { id: delivery.id },
        data: {
          status: DeliveryStatus.FAILED,
          attemptCount: attemptNumber,
          lastStatusCode: result.statusCode,
          lastError: result.errorMessage,
          failedAt: new Date(),
          nextRetryAt: null,
        },
      });
      return;
    }

    const delayMs = this.computeRetryDelayMs(attemptNumber, result.retryAfterSeconds);
    const nextRetryAt = new Date(Date.now() + delayMs);

    await this.prisma.delivery.update({
      where: { id: delivery.id },
      data: {
        status: DeliveryStatus.RETRYING,
        attemptCount: attemptNumber,
        lastStatusCode: result.statusCode,
        lastError: result.errorMessage,
        nextRetryAt,
      },
    });

    try {
      await job.moveToDelayed(nextRetryAt.getTime(), job.token);
      throw new DelayedError();
    } catch (error) {
      if (error instanceof DelayedError) {
        throw error;
      }
      this.logger.warn(
        `Failed to schedule delayed retry for delivery ${delivery.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private computeRetryDelayMs(attemptNumber: number, retryAfterSeconds: number | null): number {
    if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
      return retryAfterSeconds * 1000;
    }
    const exponential = Math.min(
      MAX_RETRY_DELAY_MS,
      BASE_RETRY_DELAY_MS * Math.pow(2, attemptNumber - 1),
    );
    const jitter = Math.floor(Math.random() * 1000);
    return exponential + jitter;
  }

  private buildOutboundHeaders(
    deliveryId: string,
    eventId: string,
    rawBody: string,
    signingSecretEncrypted: string,
    customHeadersEncrypted: string | null,
  ): Record<string, string> {
    const customHeaders: Record<string, string> = {};
    if (customHeadersEncrypted) {
      try {
        const parsed = JSON.parse(
          decryptSecret(customHeadersEncrypted, this.config.security.encryptionKey),
        ) as Record<string, unknown>;
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string') {
            customHeaders[key] = value;
          }
        }
      } catch {
      }
    }

    const secret = decryptSecret(signingSecretEncrypted, this.config.security.encryptionKey);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = computeHmacHex('sha256', secret, `${timestamp}.${rawBody}`);

    return {
      ...customHeaders,
      'x-valvelane-event-id': eventId,
      'x-valvelane-delivery-id': deliveryId,
      'x-valvelane-timestamp': String(timestamp),
      'x-valvelane-signature': `t=${timestamp},v1=${signature}`,
    };
  }
}
