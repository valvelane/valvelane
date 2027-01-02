import { InjectQueue } from '@nestjs/bullmq';
import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { DeliveryStatus, VerificationMode, WebhookProvider } from '@valvelane/shared';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import {
  InvalidWebhookSignatureException,
  QuotaExceededException,
} from '../../common/exceptions/domain.exceptions';
import { decryptSecret } from '../../common/security/crypto.util';
import { appConfig } from '../../config/app.config';
import { SANDBOX_LIMITS } from '../../config/sandbox.config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from '../delivery/delivery.constants';
import {
  extractProviderMetadata,
  verifyProviderSignature,
} from './verifiers/provider-verifiers';

@Injectable()
export class IngestService {
  private readonly logger = new Logger(IngestService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
    @InjectQueue(WEBHOOK_DELIVERIES_QUEUE)
    private readonly deliveryQueue: Queue,
  ) {}

  async ingest(
    publicToken: string,
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
    sourceIp: string | null,
  ) {
    const endpoint = await this.prisma.endpoint.findFirst({
      where: {
        publicToken,
        archivedAt: null,
        project: {
          archivedAt: null,
          organization: { archivedAt: null },
        },
      },
      include: {
        project: { select: { organizationId: true } },
      },
    });

    if (!endpoint) {
      throw new NotFoundException('Endpoint not found');
    }

    if (!endpoint.isActive) {
      throw new ForbiddenException('Endpoint is currently disabled');
    }

    const secrets: string[] = [];
    if (endpoint.signingSecretEncrypted) {
      secrets.push(decryptSecret(endpoint.signingSecretEncrypted, this.config.security.encryptionKey));
    }
    if (
      endpoint.secondarySecretEncrypted &&
      endpoint.secondarySecretExpiresAt &&
      endpoint.secondarySecretExpiresAt.getTime() > Date.now()
    ) {
      secrets.push(
        decryptSecret(endpoint.secondarySecretEncrypted, this.config.security.encryptionKey),
      );
    }

    const provider = endpoint.provider as WebhookProvider;
    const verificationMode = endpoint.verificationMode as VerificationMode;

    let signatureVerified = false;
    if (verificationMode === VerificationMode.REQUIRED) {
      const valid = verifyProviderSignature(provider, rawBody, headers, secrets);
      if (!valid) {
        throw new InvalidWebhookSignatureException();
      }
      signatureVerified = true;
    } else if (verificationMode === VerificationMode.OPTIONAL) {
      signatureVerified =
        secrets.length > 0 && verifyProviderSignature(provider, rawBody, headers, secrets);
    }

    const { providerEventId, idempotencyKey, eventType } = extractProviderMetadata(
      provider,
      headers,
      rawBody,
    );

    if (idempotencyKey) {
      const existing = await this.prisma.event.findFirst({
        where: { endpointId: endpoint.id, idempotencyKey },
        select: { id: true },
      });
      if (existing) {
        return {
          accepted: true,
          deduplicated: true,
          eventId: existing.id,
          deliveriesCreated: 0,
        };
      }
    }

    const month = new Date().toISOString().slice(0, 7);
    const organizationId = endpoint.project.organizationId;
    const sanitizedHeaders = this.sanitizeHeaders(headers);
    const contentType = this.extractContentType(headers);

    let result: { eventId: string; deliveries: Array<{ id: string; maxAttempts: number }> };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        if (this.config.policies.sandboxMode) {
          const rows = await tx.$queryRaw<Array<{ event_count: number }>>`
            INSERT INTO monthly_usage (id, organization_id, month, event_count, updated_at)
            VALUES (${randomUUID()}::uuid, ${organizationId}::uuid, ${month}, 1, NOW())
            ON CONFLICT (organization_id, month)
            DO UPDATE SET
              event_count = monthly_usage.event_count + 1,
              updated_at = NOW()
            WHERE monthly_usage.event_count < ${SANDBOX_LIMITS.monthlyEventLimitPerOrg}
            RETURNING event_count
          `;
          if (rows.length === 0) {
            throw new QuotaExceededException(
              `Monthly sandbox quota of ${SANDBOX_LIMITS.monthlyEventLimitPerOrg} events exceeded`,
            );
          }
        } else {
          await tx.monthlyUsage.upsert({
            where: {
              organizationId_month: { organizationId, month },
            },
            create: {
              organizationId,
              month,
              eventCount: 1,
            },
            update: {
              eventCount: { increment: 1 },
            },
          });
        }

        const event = await tx.event.create({
          data: {
            projectId: endpoint.projectId,
            endpointId: endpoint.id,
            providerEventId,
            idempotencyKey,
            eventType,
            headers: sanitizedHeaders as Prisma.InputJsonValue,
            rawBody: rawBody.toString('utf8'),
            contentType,
            sourceIp,
            signatureVerified,
          },
          select: { id: true },
        });

        const routes = await tx.route.findMany({
          where: {
            endpointId: endpoint.id,
            isActive: true,
            archivedAt: null,
            destination: { archivedAt: null },
          },
          select: {
            id: true,
            destinationId: true,
            destination: { select: { maxAttempts: true } },
          },
        });

        const deliveries: Array<{ id: string; maxAttempts: number }> = [];
        for (const route of routes) {
          const delivery = await tx.delivery.create({
            data: {
              projectId: endpoint.projectId,
              eventId: event.id,
              routeId: route.id,
              destinationId: route.destinationId,
              status: DeliveryStatus.PENDING,
              maxAttempts: route.destination.maxAttempts,
            },
            select: { id: true, maxAttempts: true },
          });
          deliveries.push(delivery);
        }

        return { eventId: event.id, deliveries };
      });
    } catch (error) {
      if (
        idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.event.findFirst({
          where: { endpointId: endpoint.id, idempotencyKey },
          select: { id: true },
        });
        if (existing) {
          return {
            accepted: true,
            deduplicated: true,
            eventId: existing.id,
            deliveriesCreated: 0,
          };
        }
      }
      throw error;
    }

    if (result.deliveries.length > 0) {
      try {
        await this.deliveryQueue.addBulk(
          result.deliveries.map((delivery) => ({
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
          where: { id: { in: result.deliveries.map((item) => item.id) } },
          data: { enqueuedAt: new Date() },
        });
      } catch (error) {
        this.logger.warn(
          `Buffered event ${result.eventId} in Postgres; BullMQ enqueue deferred to sweeper: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return {
      accepted: true,
      deduplicated: false,
      eventId: result.eventId,
      deliveriesCreated: result.deliveries.length,
    };
  }

  private sanitizeHeaders(
    headers: Record<string, string | string[] | undefined>,
  ): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined) {
        out[key] = value;
      }
    }
    return out;
  }

  private extractContentType(headers: Record<string, string | string[] | undefined>): string {
    const raw = headers['content-type'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return (value ?? 'application/json').slice(0, 128);
  }
}
