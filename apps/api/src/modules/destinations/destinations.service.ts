import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DeliveryStatus, DestinationStatus } from '@valvelane/shared';
import { Queue } from 'bullmq';
import { randomBytes } from 'crypto';
import { QuotaExceededException } from '../../common/exceptions/domain.exceptions';
import { encryptSecret } from '../../common/security/crypto.util';
import { assertHostResolvesSafely, validateDestinationUrl } from '../../common/security/ssrf.util';
import { appConfig } from '../../config/app.config';
import { SANDBOX_LIMITS } from '../../config/sandbox.config';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from '../delivery/delivery.constants';
import { CreateDestinationDto } from './dto/create-destination.dto';
import { RotateDestinationSecretDto } from './dto/rotate-destination-secret.dto';
import { UpdateDestinationDto } from './dto/update-destination.dto';

const SECONDARY_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class DestinationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
    @InjectQueue(WEBHOOK_DELIVERIES_QUEUE)
    private readonly deliveryQueue: Queue,
  ) {}

  async list(projectId: string) {
    const destinations = await this.prisma.destination.findMany({
      where: { projectId, archivedAt: null },
      select: {
        id: true,
        projectId: true,
        name: true,
        url: true,
        customHeadersEncrypted: true,
        secondarySecretExpiresAt: true,
        timeoutMs: true,
        maxAttempts: true,
        rateLimitPerSec: true,
        status: true,
        consecutiveFailures: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return destinations.map(({ customHeadersEncrypted, ...rest }) => ({
      ...rest,
      hasCustomHeaders: Boolean(customHeadersEncrypted),
    }));
  }

  async create(
    projectId: string,
    organizationId: string,
    actorUserId: string | null,
    dto: CreateDestinationDto,
  ) {
    if (this.config.policies.sandboxMode) {
      const count = await this.prisma.destination.count({
        where: {
          archivedAt: null,
          project: { organizationId, archivedAt: null },
        },
      });
      if (count >= SANDBOX_LIMITS.maxDestinationsPerOrg) {
        throw new QuotaExceededException(
          `Sandbox mode allows at most ${SANDBOX_LIMITS.maxDestinationsPerOrg} destinations per organization`,
        );
      }
    }

    const parsed = validateDestinationUrl(dto.url, this.config.security.allowPrivateDestinations);
    await assertHostResolvesSafely(parsed.hostname, this.config.security.allowPrivateDestinations);

    const signingSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const signingSecretEncrypted = encryptSecret(signingSecret, this.config.security.encryptionKey);
    const customHeadersEncrypted = dto.customHeaders
      ? encryptSecret(JSON.stringify(dto.customHeaders), this.config.security.encryptionKey)
      : null;

    const created = await this.prisma.$transaction(async (tx) => {
      const destination = await tx.destination.create({
        data: {
          projectId,
          name: dto.name.trim(),
          url: dto.url,
          customHeadersEncrypted,
          signingSecretEncrypted,
          timeoutMs: dto.timeoutMs ?? 10000,
          maxAttempts: dto.maxAttempts ?? 5,
          rateLimitPerSec: dto.rateLimitPerSec ?? null,
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          url: true,
          timeoutMs: true,
          maxAttempts: true,
          rateLimitPerSec: true,
          status: true,
          consecutiveFailures: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.created',
          targetType: 'destination',
          targetId: destination.id,
          metadata: { url: dto.url },
        },
        tx,
      );

      return destination;
    });

    return {
      ...created,
      hasCustomHeaders: Boolean(customHeadersEncrypted),
      signingSecret,
    };
  }

  async update(
    projectId: string,
    destinationId: string,
    actorUserId: string | null,
    dto: UpdateDestinationDto,
  ) {
    const existing = await this.prisma.destination.findFirst({
      where: { id: destinationId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Destination not found');
    }

    if (dto.url !== undefined) {
      const parsed = validateDestinationUrl(dto.url, this.config.security.allowPrivateDestinations);
      await assertHostResolvesSafely(parsed.hostname, this.config.security.allowPrivateDestinations);
    }

    let customHeadersEncrypted: string | null | undefined;
    if (dto.customHeaders === null) {
      customHeadersEncrypted = null;
    } else if (dto.customHeaders !== undefined) {
      customHeadersEncrypted = encryptSecret(
        JSON.stringify(dto.customHeaders),
        this.config.security.encryptionKey,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.destination.update({
        where: { id: destinationId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.url !== undefined ? { url: dto.url } : {}),
          ...(customHeadersEncrypted !== undefined ? { customHeadersEncrypted } : {}),
          ...(dto.timeoutMs !== undefined ? { timeoutMs: dto.timeoutMs } : {}),
          ...(dto.maxAttempts !== undefined ? { maxAttempts: dto.maxAttempts } : {}),
          ...(dto.rateLimitPerSec !== undefined ? { rateLimitPerSec: dto.rateLimitPerSec } : {}),
        },
        select: {
          id: true,
          projectId: true,
          name: true,
          url: true,
          timeoutMs: true,
          maxAttempts: true,
          rateLimitPerSec: true,
          status: true,
          consecutiveFailures: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.updated',
          targetType: 'destination',
          targetId: destinationId,
        },
        tx,
      );

      return updated;
    });
  }

  async pause(projectId: string, destinationId: string, actorUserId: string | null) {
    const existing = await this.prisma.destination.findFirst({
      where: { id: destinationId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Destination not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.destination.update({
        where: { id: destinationId },
        data: { status: DestinationStatus.PAUSED },
        select: { id: true, status: true, updatedAt: true },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.paused',
          targetType: 'destination',
          targetId: destinationId,
        },
        tx,
      );

      return updated;
    });
  }

  async resume(projectId: string, destinationId: string, actorUserId: string | null) {
    const existing = await this.prisma.destination.findFirst({
      where: { id: destinationId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Destination not found');
    }

    const { updated, pausedDeliveries } = await this.prisma.$transaction(async (tx) => {
      const dest = await tx.destination.update({
        where: { id: destinationId },
        data: {
          status: DestinationStatus.ACTIVE,
          consecutiveFailures: 0,
        },
        select: { id: true, status: true, consecutiveFailures: true, updatedAt: true },
      });

      const paused = await tx.delivery.findMany({
        where: {
          destinationId,
          status: DeliveryStatus.PAUSED,
        },
        select: { id: true, maxAttempts: true, attemptCount: true },
      });

      if (paused.length > 0) {
        await tx.delivery.updateMany({
          where: { id: { in: paused.map((item) => item.id) } },
          data: {
            status: DeliveryStatus.PENDING,
            enqueuedAt: null,
            nextRetryAt: new Date(),
          },
        });
      }

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.resumed',
          targetType: 'destination',
          targetId: destinationId,
        },
        tx,
      );

      return { updated: dest, pausedDeliveries: paused };
    });

    if (pausedDeliveries.length > 0) {
      const now = Date.now();
      await this.deliveryQueue
        .addBulk(
          pausedDeliveries.map((delivery) => ({
            name: 'deliver',
            data: { deliveryId: delivery.id },
            opts: {
              jobId: `${delivery.id}:resume:${delivery.attemptCount}:${now}`,
              attempts: delivery.maxAttempts,
              backoff: { type: 'exponential', delay: 5000 },
              removeOnComplete: 1000,
              removeOnFail: 1000,
            },
          })),
        )
        .then(() =>
          this.prisma.delivery.updateMany({
            where: { id: { in: pausedDeliveries.map((item) => item.id) } },
            data: { enqueuedAt: new Date() },
          }),
        )
        .catch(() => {});
    }

    return updated;
  }

  async rotateSecret(
    projectId: string,
    destinationId: string,
    actorUserId: string | null,
    dto: RotateDestinationSecretDto,
  ) {
    const existing = await this.prisma.destination.findFirst({
      where: { id: destinationId, projectId, archivedAt: null },
      select: { id: true, signingSecretEncrypted: true },
    });
    if (!existing) {
      throw new NotFoundException('Destination not found');
    }

    const immediate = dto.immediate ?? false;
    const newSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const newSecretEncrypted = encryptSecret(newSecret, this.config.security.encryptionKey);
    const secondarySecretEncrypted = immediate ? null : existing.signingSecretEncrypted;
    const secondarySecretExpiresAt = immediate
      ? null
      : new Date(Date.now() + SECONDARY_SECRET_OVERLAP_MS);

    await this.prisma.$transaction(async (tx) => {
      await tx.destination.update({
        where: { id: destinationId },
        data: {
          signingSecretEncrypted: newSecretEncrypted,
          secondarySecretEncrypted,
          secondarySecretExpiresAt,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.secret_rotated',
          targetType: 'destination',
          targetId: destinationId,
          metadata: { immediate },
        },
        tx,
      );
    });

    return {
      rotated: true,
      immediate,
      secondarySecretExpiresAt,
      signingSecret: newSecret,
    };
  }

  async archive(projectId: string, destinationId: string, actorUserId: string | null) {
    const existing = await this.prisma.destination.findFirst({
      where: { id: destinationId, projectId, archivedAt: null },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Destination not found');
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.destination.update({
        where: { id: destinationId },
        data: { archivedAt: now },
      });

      await tx.route.updateMany({
        where: { destinationId, archivedAt: null },
        data: { archivedAt: now, isActive: false },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'destination.archived',
          targetType: 'destination',
          targetId: destinationId,
        },
        tx,
      );
    });

    return { archived: true, archivedAt: now };
  }
}
