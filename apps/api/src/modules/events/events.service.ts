import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DeliveryStatus } from '@valvelane/shared';
import { Queue } from 'bullmq';
import { AuditService } from '../../core/audit/audit.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WEBHOOK_DELIVERIES_QUEUE } from '../delivery/delivery.constants';
import { ListEventsQueryDto } from './dto/list-events-query.dto';

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @InjectQueue(WEBHOOK_DELIVERIES_QUEUE)
    private readonly deliveryQueue: Queue,
  ) {}

  async list(projectId: string, query: ListEventsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.EventWhereInput = {
      projectId,
      ...(query.endpointId ? { endpointId: query.endpointId } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.event.findMany({
        where,
        select: {
          id: true,
          projectId: true,
          endpointId: true,
          providerEventId: true,
          idempotencyKey: true,
          eventType: true,
          contentType: true,
          sourceIp: true,
          signatureVerified: true,
          createdAt: true,
          endpoint: {
            select: { id: true, name: true, provider: true },
          },
          _count: {
            select: { deliveries: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.event.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(projectId: string, eventId: string) {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, projectId },
      include: {
        endpoint: {
          select: { id: true, name: true, provider: true, publicToken: true },
        },
        deliveries: {
          select: {
            id: true,
            destinationId: true,
            routeId: true,
            status: true,
            attemptCount: true,
            maxAttempts: true,
            lastStatusCode: true,
            lastError: true,
            deliveredAt: true,
            failedAt: true,
            createdAt: true,
            destination: {
              select: { id: true, name: true, url: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    return event;
  }

  async replay(projectId: string, eventId: string, actorUserId: string | null) {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, projectId },
      select: { id: true, endpointId: true },
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const routes = await this.prisma.route.findMany({
      where: {
        endpointId: event.endpointId,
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

    if (routes.length === 0) {
      return {
        replayed: true,
        deliveriesCreated: 0,
        deliveries: [],
      };
    }

    const deliveries = await this.prisma.$transaction(async (tx) => {
      const created: Array<{ id: string; maxAttempts: number; destinationId: string }> = [];
      for (const route of routes) {
        const delivery = await tx.delivery.create({
          data: {
            projectId,
            eventId: event.id,
            routeId: route.id,
            destinationId: route.destinationId,
            status: DeliveryStatus.PENDING,
            maxAttempts: route.destination.maxAttempts,
          },
          select: { id: true, maxAttempts: true, destinationId: true },
        });
        created.push(delivery);
      }

      await this.auditService.record(
        {
          projectId,
          actorUserId,
          action: 'event.replayed',
          targetType: 'event',
          targetId: event.id,
          metadata: { deliveriesCreated: created.length },
        },
        tx,
      );

      return created;
    });

    await this.deliveryQueue
      .addBulk(
        deliveries.map((delivery) => ({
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
      )
      .then(() =>
        this.prisma.delivery.updateMany({
          where: { id: { in: deliveries.map((item) => item.id) } },
          data: { enqueuedAt: new Date() },
        }),
      )
      .catch(() => {});

    return {
      replayed: true,
      deliveriesCreated: deliveries.length,
      deliveries,
    };
  }
}
