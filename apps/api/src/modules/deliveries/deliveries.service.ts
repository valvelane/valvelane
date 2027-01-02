import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DeliveryStatus } from '@valvelane/shared';
import { Queue } from 'bullmq';
import { ReplayNotAllowedException } from '../../common/exceptions/domain.exceptions';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from '../delivery/delivery.constants';
import { ListDeliveriesQueryDto } from './dto/list-deliveries-query.dto';

@Injectable()
export class DeliveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @InjectQueue(WEBHOOK_DELIVERIES_QUEUE)
    private readonly deliveryQueue: Queue,
  ) {}

  async list(projectId: string, query: ListDeliveriesQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.DeliveryWhereInput = {
      projectId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.destinationId ? { destinationId: query.destinationId } : {}),
      ...(query.eventId ? { eventId: query.eventId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.delivery.findMany({
        where,
        select: {
          id: true,
          projectId: true,
          eventId: true,
          destinationId: true,
          routeId: true,
          status: true,
          attemptCount: true,
          maxAttempts: true,
          lastStatusCode: true,
          lastError: true,
          replayedFromDeliveryId: true,
          nextRetryAt: true,
          deliveredAt: true,
          failedAt: true,
          createdAt: true,
          updatedAt: true,
          event: {
            select: { id: true, eventType: true, providerEventId: true, createdAt: true },
          },
          destination: {
            select: { id: true, name: true, url: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.delivery.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(projectId: string, deliveryId: string) {
    const delivery = await this.prisma.delivery.findFirst({
      where: { id: deliveryId, projectId },
      include: {
        event: {
          select: {
            id: true,
            endpointId: true,
            providerEventId: true,
            eventType: true,
            contentType: true,
            rawBody: true,
            signatureVerified: true,
            createdAt: true,
          },
        },
        destination: {
          select: { id: true, name: true, url: true, status: true },
        },
        attempts: {
          orderBy: { attemptNumber: 'asc' },
        },
      },
    });

    if (!delivery) {
      throw new NotFoundException('Delivery not found');
    }

    return delivery;
  }

  async replay(projectId: string, deliveryId: string, actorUserId: string | null) {
    const original = await this.prisma.delivery.findFirst({
      where: { id: deliveryId, projectId },
      include: {
        destination: {
          select: { archivedAt: true, maxAttempts: true },
        },
      },
    });

    if (!original) {
      throw new NotFoundException('Delivery not found');
    }

    if (original.destination.archivedAt !== null) {
      throw new ReplayNotAllowedException('Cannot replay a delivery for an archived destination');
    }

    if (
      original.status === DeliveryStatus.PENDING ||
      original.status === DeliveryStatus.PROCESSING
    ) {
      throw new ReplayNotAllowedException('Cannot replay a delivery that is currently pending or processing');
    }

    const replayed = await this.prisma.$transaction(async (tx) => {
      const created = await tx.delivery.create({
        data: {
          projectId,
          eventId: original.eventId,
          routeId: original.routeId,
          destinationId: original.destinationId,
          status: DeliveryStatus.PENDING,
          maxAttempts: original.destination.maxAttempts,
          replayedFromDeliveryId: original.id,
        },
        select: {
          id: true,
          projectId: true,
          eventId: true,
          destinationId: true,
          status: true,
          maxAttempts: true,
          replayedFromDeliveryId: true,
          createdAt: true,
        },
      });

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'delivery.replayed',
          targetType: 'delivery',
          targetId: created.id,
          metadata: { replayedFromDeliveryId: original.id },
        },
        tx,
      );

      return created;
    });

    await this.deliveryQueue
      .add(
        'deliver',
        { deliveryId: replayed.id },
        {
          jobId: replayed.id,
          attempts: replayed.maxAttempts,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      )
      .then(() =>
        this.prisma.delivery.update({
          where: { id: replayed.id },
          data: { enqueuedAt: new Date() },
        }),
      )
      .catch(() => {});

    return replayed;
  }
}
